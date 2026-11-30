-- Engagement Phase 1 (requirements doc: Dubai Life: Engagement & Monetisation Requirements): Gems, the store and its
-- daily shop, Gem packs and the starter pack (through the existing payments pipeline: an order is saved and delivered
-- once the payment is confirmed), the monthly spending cap, the 7-day login calendar and weekly quests.
--
-- Config: src/data/engagement/engagement.json, copied into app_settings 'engagement' at the end of this file
-- (scripts/engagement-sql.mjs) and checked by scripts/check-life-config.mjs.
-- Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); AED bought with real
-- money doesn't count on Richest (G-5); players' prices and rewards are all decided here, on the server (G-11).

create or replace function public.engagement() returns jsonb
language sql stable set search_path = public as $$ select setting('engagement') $$;

create or replace function public.eng_item(p_id text) returns jsonb
language sql stable set search_path = public as $$ select engagement() -> 'items' -> p_id $$;

-- ---------------------------------------------------------------- Gems

create table if not exists public.gem_wallets (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  earned bigint not null default 0 check (earned >= 0),
  bought bigint not null default 0 check (bought >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.gem_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  delta bigint not null,
  bought_delta bigint not null default 0,
  kind text not null,
  reason text,
  ref text,
  created_at timestamptz not null default now()
);
create index if not exists gem_ledger_user on public.gem_ledger (user_id, id desc);
-- A credit with a ref is paid once (a login day, a quest, a payment).
create unique index if not exists gem_ledger_credit_once on public.gem_ledger (user_id, ref) where ref is not null and delta > 0;
alter table public.gem_wallets enable row level security;
alter table public.gem_ledger enable row level security;
drop policy if exists "see own gems" on public.gem_wallets;
create policy "see own gems" on public.gem_wallets for select using (user_id = auth.uid());
drop policy if exists "see own gem ledger" on public.gem_ledger;
create policy "see own gem ledger" on public.gem_ledger for select using (user_id = auth.uid());

/** Adds or takes Gems. Bought and earned Gems are kept apart: spending uses earned Gems first; a refund (p_bought)
    takes bought ones first. A credit with a ref already paid is skipped. Returns the new total. */
create or replace function public.gem_move(p_user uuid, p_delta bigint, p_kind text, p_reason text default null, p_ref text default null, p_bought boolean default false)
returns bigint language plpgsql security definer set search_path = public as $$
declare w gem_wallets; from_earned bigint; from_bought bigint;
begin
  if p_user is null or p_delta is null or p_delta = 0 then
    return coalesce((select earned + bought from gem_wallets where user_id = p_user), 0);
  end if;
  insert into gem_wallets (user_id) values (p_user) on conflict do nothing;
  select * into w from gem_wallets where user_id = p_user for update;
  if p_delta > 0 then
    if p_ref is not null and exists (select 1 from gem_ledger where user_id = p_user and ref = p_ref and delta > 0) then return w.earned + w.bought; end if;
    update gem_wallets set earned = earned + case when p_bought then 0 else p_delta end,
                           bought = bought + case when p_bought then p_delta else 0 end, updated_at = now()
     where user_id = p_user returning * into w;
    insert into gem_ledger (user_id, delta, bought_delta, kind, reason, ref)
      values (p_user, p_delta, case when p_bought then p_delta else 0 end, p_kind, p_reason, p_ref);
  else
    if w.earned + w.bought < -p_delta then raise exception 'not_enough_gems'; end if;
    if p_bought then from_bought := least(w.bought, -p_delta); from_earned := -p_delta - from_bought;
    else from_earned := least(w.earned, -p_delta); from_bought := -p_delta - from_earned; end if;
    update gem_wallets set earned = earned - from_earned, bought = bought - from_bought, updated_at = now()
     where user_id = p_user returning * into w;
    insert into gem_ledger (user_id, delta, bought_delta, kind, reason, ref) values (p_user, p_delta, -from_bought, p_kind, p_reason, p_ref);
  end if;
  return w.earned + w.bought;
end $$;
revoke all on function public.gem_move(uuid, bigint, text, text, text, boolean) from public, anon, authenticated;

create or replace function public.gem_total(p_user uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select earned + bought from gem_wallets where user_id = p_user), 0)
$$;
revoke all on function public.gem_total(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- season XP from logins and quests
-- Season XP was only league points; logins and weekly quests now add to it too (all seasons).

create table if not exists public.season_xp_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  points int not null check (points > 0),
  source text not null,
  created_at timestamptz not null default now(),
  unique (user_id, source)
);
alter table public.season_xp_events enable row level security;
drop policy if exists "see own season xp" on public.season_xp_events;
create policy "see own season xp" on public.season_xp_events for select using (user_id = auth.uid());

create or replace function public.season_xp_add(p_user uuid, p_points int, p_source text) returns void
language sql security definer set search_path = public as $$
  insert into season_xp_events (user_id, points, source) select p_user, p_points, p_source where coalesce(p_points, 0) > 0
  on conflict do nothing
$$;
revoke all on function public.season_xp_add(uuid, int, text) from public, anon, authenticated;

create or replace function public.season_xp(p_user uuid, p_season text) returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(points) from score_events where user_id = p_user and public.season_window(p_season) @> created_at), 0)
        + coalesce((select sum(points) from season_xp_events where user_id = p_user and public.season_window(p_season) @> created_at), 0))::int
$$;

-- ---------------------------------------------------------------- the store

create table if not exists public.store_wishlist (
  user_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, item_id)
);
alter table public.store_wishlist enable row level security;
drop policy if exists "see own wishlist" on public.store_wishlist;
create policy "see own wishlist" on public.store_wishlist for select using (user_id = auth.uid());

/** Today's daily shop: rotation items picked by rarity slots, the same for everyone, new each game day (09:00 GST). */
create or replace function public.daily_shop(d int default null) returns text[]
language sql stable set search_path = public as $$
  with day as (select coalesce(d, public.life_day(now())) d),
  ranked as (
    select key id, value ->> 'rarity' r,
           row_number() over (partition by value ->> 'rarity' order by md5(key || ':' || (select d from day))) n
      from jsonb_each(engagement() -> 'items') where value ->> 'availability' = 'rotation'
  )
  select coalesce(array_agg(id order by array_position(array['legendary', 'epic', 'rare', 'common'], r), n), '{}')
    from ranked where n <= coalesce((engagement() -> 'dailyShop' -> 'slots' ->> r)::int, 0)
$$;
grant execute on function public.daily_shop(int) to authenticated;

/** Store discount in percent (Dubai Plus gets one from Phase 4). */
create or replace function public.store_discount_pct(p_user uuid) returns int
language sql stable as $$ select 0 $$;

-- ---------------------------------------------------------------- spending cap (G-8)

create table if not exists public.spend_limits (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  monthly_cap_aed numeric(12, 2) not null check (monthly_cap_aed >= 0),
  set_by uuid,
  updated_at timestamptz not null default now()
);
alter table public.spend_limits enable row level security;
drop policy if exists "see own spend limit" on public.spend_limits;
create policy "see own spend limit" on public.spend_limits for select using (user_id = auth.uid());

/** Real money spent this calendar month (Dubai time), orders waiting from the last day, and the cap. */
create or replace function public.spend_info(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'spent', coalesce((select sum(amount_aed) from payments where user_id = p_user and status = 'paid'
                        and paid_at >= (date_trunc('month', now() at time zone 'Asia/Dubai') at time zone 'Asia/Dubai')), 0),
    'pending', coalesce((select sum(amount_aed) from payments where user_id = p_user and status in ('requires_payment', 'processing')
                          and created_at > now() - interval '1 day'), 0),
    'cap', coalesce((select monthly_cap_aed from spend_limits where user_id = p_user), (engagement() -> 'spending' ->> 'monthlyCapAed')::numeric, 1000),
    'warnPct', coalesce(engagement() -> 'spending' -> 'warnPct', '[50, 80]'::jsonb))
$$;
revoke all on function public.spend_info(uuid) from public, anon, authenticated;

create or replace function public.my_spending() returns jsonb
language sql stable security definer set search_path = public as $$ select public.spend_info(auth.uid()) $$;
grant execute on function public.my_spending() to authenticated;

-- Every player purchase is checked against the cap (business payments aren't).
create or replace function public.enforce_spend_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare i jsonb;
begin
  if new.purpose in ('venue_subscription', 'ad_campaign') then return new; end if;
  i := public.spend_info(new.user_id);
  if (i ->> 'spent')::numeric + (i ->> 'pending')::numeric + new.amount_aed > (i ->> 'cap')::numeric then raise exception 'spend_limit'; end if;
  return new;
end $$;
drop trigger if exists enforce_spend_cap on public.payments;
create trigger enforce_spend_cap before insert on public.payments for each row execute function public.enforce_spend_cap();

create or replace function public.admin_set_spend_limit(p_user uuid, p_cap numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(array['finance']);
  if p_cap is null then delete from spend_limits where user_id = p_user;
  else insert into spend_limits (user_id, monthly_cap_aed, set_by) values (p_user, p_cap, auth.uid())
       on conflict (user_id) do update set monthly_cap_aed = excluded.monthly_cap_aed, set_by = excluded.set_by, updated_at = now();
  end if;
  perform log_audit('spend_limit.set', p_user::text, jsonb_build_object('cap', p_cap));
end $$;
grant execute on function public.admin_set_spend_limit(uuid, numeric) to authenticated;

-- ---------------------------------------------------------------- buying in the store

create or replace function public.store_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); w gem_wallets; d int := public.life_day(now()); joined int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into w from gem_wallets where user_id = me;
  select public.life_day(created_at) into joined from profiles where id = me;
  return jsonb_build_object(
    'gems', coalesce(w.earned, 0) + coalesce(w.bought, 0), 'earned', coalesce(w.earned, 0), 'bought', coalesce(w.bought, 0),
    'today', to_jsonb(public.daily_shop(d)),
    'nextAt', to_timestamp((d + 1) * 86400 + 5 * 3600),
    'owned', coalesce((select jsonb_agg(item_id) from player_cosmetics where user_id = me), '[]'::jsonb),
    'equipped', coalesce((select jsonb_agg(item_id) from player_cosmetics where user_id = me and equipped), '[]'::jsonb),
    'wishlist', coalesce((select jsonb_agg(item_id) from store_wishlist where user_id = me), '[]'::jsonb),
    'discountPct', public.store_discount_pct(me),
    'firstDouble', coalesce((engagement() ->> 'firstPurchaseDouble')::boolean, false)
                   and not exists (select 1 from payments where user_id = me and purpose = 'gems' and fulfilled_at is not null),
    'starter', not exists (select 1 from payments where user_id = me and purpose = 'starter' and status in ('paid', 'refunded'))
               and d - coalesce(joined, d) + 1 >= coalesce((engagement() -> 'starter' ->> 'fromDay')::int, 1),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'purpose', purpose, 'ref', ref, 'amount', amount_aed, 'at', created_at) order by created_at desc)
                           from payments where user_id = me and purpose in ('gems', 'starter') and status in ('requires_payment', 'processing')
                            and created_at > now() - interval '7 days'), '[]'::jsonb),
    'spending', public.spend_info(me));
end $$;
grant execute on function public.store_state() to authenticated;

/** Buy a store item with Gems, or with game AED where it has an AED price. Rotation items only while in today's shop. */
create or replace function public.buy_store_item(p_item text, p_currency text default 'gems') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); it jsonb := public.eng_item(p_item); av text; price bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if it is null then raise exception 'unknown_item'; end if;
  av := it ->> 'availability';
  if av not in ('always', 'rotation') then raise exception 'not_for_sale'; end if;
  if av = 'rotation' and not (p_item = any (public.daily_shop())) then raise exception 'not_in_shop'; end if;
  if exists (select 1 from player_cosmetics where user_id = me and item_id = p_item) then raise exception 'already_owned'; end if;
  if p_currency = 'gems' then
    price := (it ->> 'gems')::bigint;
    if coalesce(price, 0) <= 0 then raise exception 'not_for_sale'; end if;
    price := price - price * public.store_discount_pct(me) / 100;
    perform public.gem_move(me, -price, 'store', it ->> 'name', 'store:' || p_item);
  elsif p_currency = 'aed' then
    price := (it ->> 'aed')::bigint;
    if price is null then raise exception 'gems_only'; end if;
    perform coin_move(me, -price, 'spend', 'Store: ' || (it ->> 'name'), 'store:' || p_item);
  else raise exception 'invalid_currency'; end if;
  perform public.grant_cosmetic(me, p_item, 'store');
  return jsonb_build_object('item', p_item, 'paid', price, 'currency', p_currency, 'gems', public.gem_total(me));
end $$;
grant execute on function public.buy_store_item(text, text) to authenticated;

create or replace function public.toggle_wish(p_item text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if public.eng_item(p_item) is null then raise exception 'unknown_item'; end if;
  delete from store_wishlist where user_id = auth.uid() and item_id = p_item;
  if found then return false; end if;
  insert into store_wishlist (user_id, item_id) values (auth.uid(), p_item);
  return true;
end $$;
grant execute on function public.toggle_wish(text) to authenticated;

/** Wear a title, frame, badge or name tag (one of each kind). Null takes it off. */
create or replace function public.equip_cosmetic(p_kind text, p_item text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if p_kind not in ('title', 'frame', 'badge', 'tag') then raise exception 'invalid_kind'; end if;
  if p_item is not null and (split_part(p_item, ':', 1) <> p_kind or not exists (select 1 from player_cosmetics where user_id = me and item_id = p_item)) then
    raise exception 'not_owned';
  end if;
  update player_cosmetics set equipped = (item_id = p_item) where user_id = me and split_part(item_id, ':', 1) = p_kind;
end $$;
grant execute on function public.equip_cosmetic(text, text) to authenticated;

-- Premium paints from the store can be chosen at the dealer and the paint shop by whoever owns them.
create or replace function public.car_paint_ok(p_color text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_color is null or (car_paint_rule() -> 'colors') ? lower(p_color)
      or exists (select 1 from player_cosmetics c where c.user_id = auth.uid() and c.item_id like 'paint:%'
                  and lower(public.eng_item(c.item_id) -> 'look' ->> 'color') = lower(p_color))
$$;

-- ---------------------------------------------------------------- Gem packs and the starter pack

alter table public.payments drop constraint if exists payments_purpose_check;
alter table public.payments add constraint payments_purpose_check
  check (purpose in ('coins', 'venue_subscription', 'ad_campaign', 'season_pass', 'plus', 'gems', 'starter', 'piggy'));

create or replace function public.create_gem_payment(p_pack text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); pk jsonb; p uuid; dbl boolean;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select value into pk from jsonb_array_elements(engagement() -> 'gemPacks') value where value ->> 'id' = p_pack;
  if pk is null then raise exception 'unknown_pack'; end if;
  dbl := coalesce((engagement() ->> 'firstPurchaseDouble')::boolean, false)
         and not exists (select 1 from payments where user_id = me and purpose = 'gems' and fulfilled_at is not null);
  insert into payments (user_id, purpose, ref, description, amount_aed, meta)
    values (me, 'gems', p_pack, (pk ->> 'name') || ' · ' || (pk ->> 'gems') || ' Gems', (pk ->> 'priceAed')::numeric,
            jsonb_build_object('gems', (pk ->> 'gems')::bigint, 'bonus', coalesce((pk ->> 'bonus')::bigint, 0), 'double', dbl))
    returning id into p;
  return p;
end $$;
grant execute on function public.create_gem_payment(text) to authenticated;

create or replace function public.create_starter_payment() returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s jsonb := engagement() -> 'starter'; p uuid;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not coalesce((public.store_state() ->> 'starter')::boolean, false) then raise exception 'starter_unavailable'; end if;
  insert into payments (user_id, purpose, ref, description, amount_aed, meta)
    values (me, 'starter', 'starter', s ->> 'name', (s ->> 'priceAed')::numeric,
            jsonb_build_object('gems', (s ->> 'gems')::bigint, 'items', s -> 'items'))
    returning id into p;
  return p;
end $$;
grant execute on function public.create_starter_payment() to authenticated;

-- Delivering a confirmed payment (the existing purposes unchanged, plus Gems and the starter pack).
create or replace function public.fulfill_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare pay payments; n bigint; it text;
begin
  select * into pay from payments where id = p_payment for update;
  if pay.id is null then raise exception 'payment_missing'; end if;
  if pay.status <> 'paid' or pay.fulfilled_at is not null then return; end if;  -- idempotent
  if pay.purpose = 'coins' then
    perform coin_move(pay.user_id, (pay.meta ->> 'coins')::bigint + coalesce((pay.meta ->> 'bonus')::bigint, 0), 'purchase', pay.description, pay.id::text);
  elsif pay.purpose = 'venue_subscription' then
    update venue_subscriptions set status = 'active', cancel_at_period_end = false,
      current_period_end = greatest(coalesce(current_period_end, now()), now()) + interval '1 month'
    where id = pay.ref::uuid;
  elsif pay.purpose = 'ad_campaign' then
    update ad_campaigns set status = 'pending_review' where id = pay.ref::uuid and status = 'pending_payment';
  elsif pay.purpose = 'season_pass' then
    insert into season_passes (user_id, season_id) values (pay.user_id, pay.ref) on conflict do nothing;
  elsif pay.purpose = 'plus' then
    insert into plus_members (user_id, active_until) values (pay.user_id, now() + interval '1 month')
      on conflict (user_id) do update set active_until = greatest(plus_members.active_until, now()) + interval '1 month';
    perform public.grant_cosmetic(pay.user_id, 'badge:plus', 'plus');
  elsif pay.purpose = 'gems' then
    n := (pay.meta ->> 'gems')::bigint + coalesce((pay.meta ->> 'bonus')::bigint, 0);
    -- Double Gems only on the first pack actually delivered.
    if coalesce((pay.meta ->> 'double')::boolean, false)
       and not exists (select 1 from payments where user_id = pay.user_id and purpose = 'gems' and fulfilled_at is not null and id <> pay.id) then
      n := n * 2;
    end if;
    perform public.gem_move(pay.user_id, n, 'purchase', pay.description, 'pay:' || pay.id, true);
  elsif pay.purpose = 'starter' then
    perform public.gem_move(pay.user_id, (pay.meta ->> 'gems')::bigint, 'purchase', pay.description, 'pay:' || pay.id, true);
    for it in select jsonb_array_elements_text(coalesce(pay.meta -> 'items', '[]'::jsonb)) loop
      perform public.grant_cosmetic(pay.user_id, it, 'starter');
    end loop;
  elsif pay.purpose = 'piggy' then
    perform public.gem_move(pay.user_id, (pay.meta ->> 'gems')::bigint, 'purchase', pay.description, 'pay:' || pay.id, true);
  end if;
  update payments set fulfilled_at = now() where id = p_payment;
end $$;
revoke all on function public.fulfill_payment(uuid) from public, anon, authenticated;

-- Refunds (unchanged for the existing purposes): Gems take back what's left of the purchase.
create or replace function public.admin_refund(p_payment uuid, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare pay payments; coins bigint; bal bigint; g bigint;
begin
  perform require_admin(array['finance']);
  select * into pay from payments where id = p_payment for update;
  if pay.status <> 'paid' then raise exception 'not_refundable'; end if;
  if pay.purpose = 'coins' then
    coins := (pay.meta ->> 'coins')::bigint + coalesce((pay.meta ->> 'bonus')::bigint, 0);
    select balance into bal from profiles where id = pay.user_id;
    perform coin_move(pay.user_id, -least(coins, coalesce(bal, 0)), 'refund', p_note, pay.id::text);
  elsif pay.purpose = 'venue_subscription' then
    update venue_subscriptions set status = 'cancelled' where id = pay.ref::uuid;
  elsif pay.purpose = 'ad_campaign' then
    update ad_campaigns set status = 'cancelled' where id = pay.ref::uuid;
  elsif pay.purpose = 'season_pass' then
    delete from season_passes where user_id = pay.user_id and season_id = pay.ref;
  elsif pay.purpose = 'plus' then
    update plus_members set active_until = active_until - interval '1 month' where user_id = pay.user_id;
  elsif pay.purpose in ('gems', 'starter', 'piggy') then
    g := coalesce((select sum(delta) from gem_ledger where user_id = pay.user_id and ref = 'pay:' || pay.id and delta > 0), 0);
    -- Only bought Gems go back: what's left of them, never Gems the player earned.
    g := least(g, coalesce((select bought from gem_wallets where user_id = pay.user_id), 0));
    if g > 0 then perform public.gem_move(pay.user_id, -g, 'refund', p_note, null, true); end if;
    if pay.purpose = 'starter' then
      delete from player_cosmetics where user_id = pay.user_id and source = 'starter';
    end if;
  end if;
  update payments set status = 'refunded', refunded_at = now() where id = p_payment;
  perform log_audit('payment.refund', p_payment::text, jsonb_build_object('note', p_note, 'amount', pay.amount_aed));
end $$;
grant execute on function public.admin_refund(uuid, text) to authenticated;

-- ---------------------------------------------------------------- Richest: bought AED doesn't count (G-5)

create or replace function public.bought_aed(p_user uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(0, coalesce((select sum(l.delta) from coin_ledger l where l.user_id = p_user
           and (l.kind = 'purchase' or (l.kind = 'refund' and l.ref in (select id::text from payments where user_id = p_user and purpose = 'coins')))), 0))::bigint
$$;
revoke all on function public.bought_aed(uuid) from public, anon, authenticated;

create or replace function public.richest_users(p_limit int default 10) returns jsonb
language sql stable security definer set search_path = public as $$
  with homes as (
    select f.owner_id as id, sum(coalesce(
             (select pp.price from property_purchases pp where pp.flat_id = f.id and pp.user_id = f.owner_id order by pp.bought_at desc limit 1),
             f.sale_price, 0)) as v
      from flats f where f.owner_id is not null group by 1
  ),
  cars as (select c.user_id as id, sum(coalesce(c.price, 0)) as v from owned_cars c where not coalesce(c.is_stolen, false) group by 1),
  worth as (
    select p.id, greatest(0, p.balance - public.bought_aed(p.id)) as cash, coalesce(h.v, 0) as homes, coalesce(c.v, 0) as cars,
           greatest(0, p.balance - public.bought_aed(p.id)) + coalesce(h.v, 0) + coalesce(c.v, 0) as total
      from profiles p left join homes h on h.id = p.id left join cars c on c.id = p.id
     where p.username is not null and not off_leaderboard(p.id)
  )
  select coalesce(jsonb_agg(x order by (x ->> 'total')::numeric desc), '[]'::jsonb) from (
    select jsonb_build_object('id', p.id, 'username', p.username, 'look', p.citizen -> 'look',
             'total', w.total, 'cash', w.cash, 'homes', w.homes, 'cars', w.cars, 'friend', friend_status(auth.uid(), p.id),
             'iFollow', exists (select 1 from follows f where f.follower_id = auth.uid() and f.followee_id = p.id)) as x
      from worth w join profiles p on p.id = w.id
     order by w.total desc
     limit greatest(1, least(coalesce(p_limit, 10), 50))) t
$$;
revoke all on function public.richest_users(int) from public, anon;
grant execute on function public.richest_users(int) to authenticated;

-- ---------------------------------------------------------------- the 7-day login calendar (M-1)

create table if not exists public.login_days (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day int not null,
  streak int not null,
  saver boolean not null default false,
  reward jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.login_days enable row level security;
drop policy if exists "see own login days" on public.login_days;
create policy "see own login days" on public.login_days for select using (user_id = auth.uid());

create or replace function public.my_daily_login() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); d int := public.life_day(now()); last login_days; cyc jsonb := engagement() -> 'dailyLogin' -> 'cycle';
        streak int; claimed boolean; next int; savers int; used int; m text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into last from login_days where user_id = me order by day desc limit 1;
  claimed := last.day = d;
  used := (select count(*) from login_days where user_id = me and saver
            and to_char(to_timestamp(day * 86400 + 5 * 3600) at time zone 'Asia/Dubai', 'YYYYMM') = to_char(now() at time zone 'Asia/Dubai', 'YYYYMM'));
  savers := greatest(0, coalesce((engagement() -> 'dailyLogin' ->> 'saversPerMonth')::int, 0) - used);
  streak := case when last.day is null then 0
                 when last.day >= d - 1 then last.streak
                 when last.day = d - 2 and savers > 0 then last.streak
                 else 0 end;
  next := case when claimed then streak else streak + 1 end;   -- the day number today's reward is for
  select key into m from jsonb_each(engagement() -> 'dailyLogin' -> 'milestones') where key::int > streak order by key::int limit 1;
  return jsonb_build_object('streak', streak, 'claimedToday', coalesce(claimed, false), 'day', next,
    'cyclePos', ((next - 1) % jsonb_array_length(cyc)) + 1, 'cycle', cyc, 'saversLeft', savers,
    'nextMilestone', m::int, 'milestones', engagement() -> 'dailyLogin' -> 'milestones',
    'nextAt', to_timestamp((d + 1) * 86400 + 5 * 3600));
end $$;
grant execute on function public.my_daily_login() to authenticated;

/** Collect today's login reward (once a game day). A single missed day is covered by a monthly streak saver. */
create or replace function public.claim_daily_login() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d int := public.life_day(now()); st jsonb; s int; saver boolean := false; last login_days;
        r jsonb; ms jsonb; gems bigint := 0; aed bigint := 0; paid bigint := 0; items jsonb := '[]'::jsonb; xp int := 0;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  st := public.my_daily_login();
  if (st ->> 'claimedToday')::boolean then raise exception 'already_claimed'; end if;
  select * into last from login_days where user_id = me order by day desc limit 1;
  s := (st ->> 'day')::int;
  saver := last.day = d - 2 and s > 1;
  r := (st -> 'cycle') -> ((st ->> 'cyclePos')::int - 1);
  ms := engagement() -> 'dailyLogin' -> 'milestones' -> s::text;
  gems := coalesce((r ->> 'gems')::bigint, 0) + coalesce((ms ->> 'gems')::bigint, 0);
  aed := coalesce((r ->> 'aed')::bigint, 0) + coalesce((ms ->> 'aed')::bigint, 0);
  xp := coalesce((r ->> 'xp')::int, 0);
  if r ? 'item' then items := items || jsonb_build_array(r ->> 'item'); end if;
  if ms ? 'item' then items := items || jsonb_build_array(ms ->> 'item'); end if;
  insert into login_days (user_id, day, streak, saver, reward) values (me, d, s, saver,
    jsonb_build_object('gems', gems, 'aed', aed, 'items', items, 'xp', xp, 'milestone', ms is not null));
  if gems > 0 then perform public.gem_move(me, gems, 'login', 'Login day ' || s, 'login:' || d); end if;
  if aed > 0 then
    paid := earn_scaled(aed, 'login:' || d);
    perform coin_move(me, aed, 'grant', 'Daily login: day ' || s, 'login:' || d);
  end if;
  perform public.grant_cosmetic(me, x, 'login') from jsonb_array_elements_text(items) x;
  perform public.season_xp_add(me, xp, 'login:' || d);
  return jsonb_build_object('day', s, 'gems', gems, 'aed', paid, 'items', items, 'xp', xp, 'milestone', ms is not null, 'saver', saver);
end $$;
grant execute on function public.claim_daily_login() to authenticated;

-- ---------------------------------------------------------------- weekly quests (F-4)

create table if not exists public.weekly_quest_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  week int not null,
  quest text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, week, quest)
);
alter table public.weekly_quest_claims enable row level security;
drop policy if exists "see own weekly quests" on public.weekly_quest_claims;
create policy "see own weekly quests" on public.weekly_quest_claims for select using (user_id = auth.uid());

/** A league week as a time range (it starts on the game day league_week counts from). */
create or replace function public.week_range(w int) returns tstzrange
language sql immutable as $$ select tstzrange(to_timestamp((7 * w + 4) * 86400 + 5 * 3600), to_timestamp((7 * w + 11) * 86400 + 5 * 3600)) $$;

/** This week's quests: the same for everyone, picked from the pool. */
create or replace function public.weekly_picks(w int) returns text[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(id order by h), '{}') from (
    select q ->> 'id' id, md5(w || ':' || (q ->> 'id')) h from jsonb_array_elements(engagement() -> 'weeklyQuests' -> 'pool') q
     order by h limit coalesce((engagement() -> 'weeklyQuests' ->> 'perWeek')::int, 7)) t
$$;

/** How far a player is on a quest this week, counted from what really happened. */
create or replace function public.weekly_count(p_user uuid, p_quest text, w int) returns int
language sql stable security definer set search_path = public as $$
  with r as (select public.week_range(w) r)
  select case p_quest
    when 'games' then (select count(*) from game_results g, r where g.user_id = p_user and r.r @> g.created_at)
    when 'host' then (select count(*) from invites i, r where i.host_id = p_user and not coalesce(i.cancelled, false) and r.r @> i.created_at)
    when 'attend' then (select count(*) from invite_guests g, r where g.user_id = p_user and g.arrived_at is not null and r.r @> g.arrived_at)
    when 'flight' then (select count(*) from flights f, r where f.user_id = p_user and f.status = 'landed' and r.r @> f.landed_at)
    when 'messages' then (select count(*) from messages m, r where m.from_id = p_user and r.r @> m.created_at)
    when 'friends' then (select count(*) from friendships f, r where p_user in (f.user_id, f.friend_id) and r.r @> f.created_at)
    when 'follow' then (select count(*) from follows f, r where f.follower_id = p_user and r.r @> f.created_at)
    when 'gift' then (select count(*) from coin_ledger l, r where l.user_id = p_user and l.kind = 'transfer_out' and r.r @> l.created_at)
    when 'drive' then (select count(*) from car_parkings c, r where c.user_id = p_user and r.r @> c.parked_at)
    when 'lesson' then (select count(*) from score_events e, r where e.user_id = p_user and e.source like 'lesson:%' and r.r @> e.created_at)
    when 'login' then (select count(*) from login_days l where l.user_id = p_user and l.day >= 7 * w + 4 and l.day < 7 * w + 11)
    when 'post' then (select count(*) from feed_posts p, r where p.actor_id = p_user and p.kind = 'post' and r.r @> p.created_at)
    when 'box' then (select count(*) from mission_claims m where m.user_id = p_user and m.mission = 'box' and m.day >= 7 * w + 4 and m.day < 7 * w + 11)
    else 0 end::int
$$;
revoke all on function public.weekly_count(uuid, text, int) from public, anon, authenticated;

create or replace function public.my_weekly_quests() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); w int := public.league_week(now()); out jsonb := '[]'::jsonb; q jsonb; n int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  for q in select value from jsonb_array_elements(engagement() -> 'weeklyQuests' -> 'pool') value
            where value ->> 'id' = any (public.weekly_picks(w)) order by array_position(public.weekly_picks(w), value ->> 'id') loop
    n := public.weekly_count(me, q ->> 'id', w);
    out := out || jsonb_build_object('id', q ->> 'id', 'count', least(n, (q ->> 'target')::int), 'target', (q ->> 'target')::int,
      'done', n >= (q ->> 'target')::int, 'gems', (q ->> 'gems')::int, 'xp', (q ->> 'xp')::int,
      'claimed', exists (select 1 from weekly_quest_claims c where c.user_id = me and c.week = w and c.quest = q ->> 'id'));
  end loop;
  return jsonb_build_object('week', w, 'endsAt', upper(public.week_range(w)), 'quests', out);
end $$;
grant execute on function public.my_weekly_quests() to authenticated;

create or replace function public.claim_weekly_quest(p_quest text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); w int := public.league_week(now()); q jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not (p_quest = any (public.weekly_picks(w))) then raise exception 'not_this_week'; end if;
  select value into q from jsonb_array_elements(engagement() -> 'weeklyQuests' -> 'pool') value where value ->> 'id' = p_quest;
  if public.weekly_count(me, p_quest, w) < (q ->> 'target')::int then raise exception 'not_done'; end if;
  insert into weekly_quest_claims (user_id, week, quest) values (me, w, p_quest) on conflict do nothing;
  if not found then raise exception 'already_claimed'; end if;
  perform public.gem_move(me, (q ->> 'gems')::bigint, 'quest', q ->> 'label', 'wq:' || w || ':' || p_quest);
  perform public.season_xp_add(me, (q ->> 'xp')::int, 'wq:' || w || ':' || p_quest);
  return jsonb_build_object('gems', (q ->> 'gems')::int, 'xp', (q ->> 'xp')::int);
end $$;
grant execute on function public.claim_weekly_quest(text) to authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement & monetisation config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (generated by scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); bought AED never counts on Richest (G-5).","gemPacks":[{"id":"handful","name":"Handful of Gems","gems":100,"bonus":0,"priceAed":4.99},{"id":"pouch","name":"Pouch of Gems","gems":400,"bonus":20,"priceAed":18.99},{"id":"bag","name":"Bag of Gems","gems":800,"bonus":80,"priceAed":36.99,"tag":"Popular"},{"id":"chest","name":"Chest of Gems","gems":1600,"bonus":250,"priceAed":74.99},{"id":"vault","name":"Vault of Gems","gems":4000,"bonus":800,"priceAed":184.99,"tag":"Best value"}],"firstPurchaseDouble":true,"starter":{"name":"Starter Pack","priceAed":4.99,"gems":300,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":1200,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":1500,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":100,"aed":50000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":1400,"availability":"rotation","look":{"color":"#d4af37"}}},"dailyLogin":{"cycle":[{"gems":5,"xp":15},{"aed":5000,"xp":15},{"gems":10,"xp":15},{"aed":10000,"xp":15},{"gems":15,"xp":15},{"aed":20000,"xp":15},{"gems":40,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"gems":100,"item":"tag:shop:streak-30"},"60":{"gems":200,"item":"title:shop:devoted"},"100":{"gems":500,"item":"frame:shop:century"}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":15,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":20,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":15,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":20,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":10,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":15,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":10,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":15,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":10,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":15,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":20,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":10,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":20,"xp":60}]}}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
