-- Engagement Phase 5, the player economy: limited numbered items (R-3), the Souk resale market for Gems with a 30% fee
-- (R-4) and item-for-item trades between friends with a 24-hour hold (R-9), creator codes paying creators a share of their
-- supporters' real-money spending (F-11), player-designed name tags sold in the Store once approved (R-12), building
-- landmarks in each city with game AED (M-12), liking homes and the home of the week (R-13), comeback rewards (SO-7) and
-- the invite ladder (SO-8). Gems stay virtual: the Souk trades only in Gems and nothing is ever cashed out (G-4).
-- Config: src/data/engagement/engagement.json → items, market, creators, ugc, landmarks, homeLikes, comeback, referralLadder.

alter table public.player_cosmetics add column if not exists serial int;

-- ---------------------------------------------------------------- player-designed name tags (R-12)

create sequence if not exists public.ugc_seq;
create table if not exists public.ugc_items (
  id text primary key,                         -- tag:ugc:<n>
  creator_id uuid not null references public.profiles (id) on delete cascade,
  name text not null,
  look jsonb not null,
  price int not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists ugc_items_status on public.ugc_items (status, created_at desc);
alter table public.ugc_items enable row level security;
drop policy if exists "approved designs are public" on public.ugc_items;
create policy "approved designs are public" on public.ugc_items for select using (status = 'approved' or creator_id = auth.uid() or public.is_admin());

-- Store items: the config's, plus approved player designs.
create or replace function public.eng_item(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(engagement() -> 'items' -> p_id,
    (select jsonb_build_object('name', u.name, 'rarity', 'epic', 'gems', u.price, 'availability', 'ugc', 'look', u.look, 'creator', u.creator_id)
       from ugc_items u where u.id = p_id and u.status = 'approved'))
$$;

create or replace function public.submit_tag_design(p_name text, p_bg1 text, p_bg2 text, p_fg text) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'ugc'; nm text := trim(p_name); nid text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if nm is null or length(nm) < 3 or length(nm) > (cfg ->> 'nameMax')::int or nm ~* '(https?://|www\.|\d{6,})' then raise exception 'invalid_name'; end if;
  if not (p_bg1 ~ '^#[0-9a-fA-F]{6}$' and p_bg2 ~ '^#[0-9a-fA-F]{6}$' and p_fg ~ '^#[0-9a-fA-F]{6}$') then raise exception 'invalid_colour'; end if;
  if (select count(*) from ugc_items where creator_id = me and status = 'pending') >= (cfg ->> 'maxPending')::int then raise exception 'too_many_pending'; end if;
  nid := 'tag:ugc:' || nextval('ugc_seq');
  insert into ugc_items (id, creator_id, name, look, price)
    values (nid, me, nm || ' tag', jsonb_build_object('bg', 'linear-gradient(90deg,' || lower(p_bg1) || ',' || lower(p_bg2) || ')', 'fg', lower(p_fg)), (cfg ->> 'tagPriceGems')::int);
  return nid;
end $$;
grant execute on function public.submit_tag_design(text, text, text, text) to authenticated;

create or replace function public.store_designs() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'look', u.look, 'gems', u.price, 'status', u.status, 'creator', p.username, 'mine', u.creator_id = auth.uid(),
           'sold', (select count(*) from player_cosmetics c where c.item_id = u.id)) order by u.created_at desc), '[]'::jsonb)
    from ugc_items u join profiles p on p.id = u.creator_id where u.status = 'approved' or u.creator_id = auth.uid()
$$;
grant execute on function public.store_designs() to authenticated;

create or replace function public.admin_designs() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin(null);
  return coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'look', u.look, 'status', u.status, 'creator', p.username, 'at', u.created_at) order by u.created_at desc)
                     from ugc_items u join profiles p on p.id = u.creator_id where u.status = 'pending' or u.created_at > now() - interval '30 days'), '[]'::jsonb);
end $$;
grant execute on function public.admin_designs() to authenticated;

create or replace function public.admin_review_design(p_id text, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(null);
  update ugc_items set status = case when p_approve then 'approved' else 'rejected' end, reviewed_by = auth.uid() where id = p_id and status = 'pending';
  if not found then raise exception 'not_pending'; end if;
  perform log_audit('design.review', p_id, jsonb_build_object('approve', p_approve));
end $$;
grant execute on function public.admin_review_design(text, boolean) to authenticated;

-- ---------------------------------------------------------------- buying: limited drops and player designs too

/** How many of a limited item are sold, and its supply. */
create or replace function public.limited_stats() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(key, jsonb_build_object('supply', (value ->> 'supply')::int,
           'sold', (select count(*) from player_cosmetics c where c.item_id = key))), '{}'::jsonb)
    from jsonb_each(engagement() -> 'items') where value ->> 'availability' = 'limited'
$$;
grant execute on function public.limited_stats() to authenticated;

create or replace function public.item_owners(p_item text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('username', p.username, 'serial', c.serial) order by c.serial nulls last, c.created_at), '[]'::jsonb)
    from player_cosmetics c join profiles p on p.id = c.user_id where c.item_id = p_item
$$;
grant execute on function public.item_owners(text) to authenticated;

create or replace function public.buy_store_item(p_item text, p_currency text default 'gems') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); it jsonb := public.eng_item(p_item); av text; price bigint; serial_ int; cut bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if it is null then raise exception 'unknown_item'; end if;
  av := it ->> 'availability';
  if av not in ('always', 'rotation', 'limited', 'ugc') then raise exception 'not_for_sale'; end if;
  if av = 'rotation' and not (p_item = any (public.daily_shop())) then raise exception 'not_in_shop'; end if;
  if exists (select 1 from player_cosmetics where user_id = me and item_id = p_item) then raise exception 'already_owned'; end if;
  if av = 'limited' then
    perform pg_advisory_xact_lock(hashtext('limited:' || p_item));
    if (select count(*) from player_cosmetics where item_id = p_item) >= (it ->> 'supply')::int then raise exception 'sold_out'; end if;
    serial_ := coalesce((select max(serial) from player_cosmetics where item_id = p_item), 0) + 1;
    if p_currency <> 'gems' then raise exception 'gems_only'; end if;
  end if;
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
  if serial_ is not null then update player_cosmetics set serial = serial_ where user_id = me and item_id = p_item; end if;
  -- A player design pays its designer a share, as earned Gems.
  if av = 'ugc' and (it ->> 'creator')::uuid <> me then
    cut := price * coalesce((engagement() -> 'ugc' ->> 'creatorPct')::int, 0) / 100;
    if cut > 0 then perform public.gem_move((it ->> 'creator')::uuid, cut, 'ugc', 'Your design sold: ' || (it ->> 'name'), 'ugc:' || me || ':' || p_item); end if;
  end if;
  return jsonb_build_object('item', p_item, 'paid', price, 'currency', p_currency, 'gems', public.gem_total(me), 'serial', serial_);
end $$;
grant execute on function public.buy_store_item(text, text) to authenticated;

-- ---------------------------------------------------------------- the Souk (R-4) and trades (R-9)

create table if not exists public.market_listings (
  id bigint generated always as identity primary key,
  seller_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null,
  serial int,
  price int not null check (price > 0),
  status text not null default 'open' check (status in ('open', 'sold', 'cancelled')),
  buyer_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  sold_at timestamptz
);
create index if not exists market_open on public.market_listings (status, item_id, price);
create unique index if not exists market_one_open on public.market_listings (seller_id, item_id) where status = 'open';
create table if not exists public.trade_offers (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.profiles (id) on delete cascade,
  to_id uuid not null references public.profiles (id) on delete cascade,
  give_item text not null,
  want_item text not null,
  status text not null default 'open' check (status in ('open', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now()
);
create index if not exists trade_offers_to on public.trade_offers (to_id, status);
alter table public.market_listings enable row level security;
alter table public.trade_offers enable row level security;
drop policy if exists "listings are public" on public.market_listings;
create policy "listings are public" on public.market_listings for select using (true);
drop policy if exists "see own trades" on public.trade_offers;
create policy "see own trades" on public.trade_offers for select using (auth.uid() in (from_id, to_id));

/** Can this item change hands, and has its owner held it long enough? */
create or replace function public.tradeable(p_user uuid, p_item text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from player_cosmetics c where c.user_id = p_user and c.item_id = p_item
                  and c.created_at < now() - make_interval(hours => (engagement() -> 'market' ->> 'holdHours')::int))
     and (engagement() -> 'market' -> 'tradeable') ? (public.eng_item(p_item) ->> 'availability')
$$;
revoke all on function public.tradeable(uuid, text) from public, anon, authenticated;

/** Hand an item from one player to another (its number goes with it); it's a new arrival for the hold. */
create or replace function public.move_item(p_from uuid, p_to uuid, p_item text, p_source text) returns void
language plpgsql security definer set search_path = public as $$
declare s int;
begin
  delete from player_cosmetics where user_id = p_from and item_id = p_item returning serial into s;
  if not found then raise exception 'not_owned'; end if;
  insert into player_cosmetics (user_id, item_id, source, serial) values (p_to, p_item, p_source, s);
  update market_listings set status = 'cancelled' where seller_id = p_from and item_id = p_item and status = 'open';
  update trade_offers set status = 'cancelled' where status = 'open' and ((from_id = p_from and give_item = p_item) or (to_id = p_from and want_item = p_item));
end $$;
revoke all on function public.move_item(uuid, uuid, text, text) from public, anon, authenticated;

create or replace function public.list_for_sale(p_item text, p_price int) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'market'; lid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_price < (cfg ->> 'minPrice')::int or p_price > (cfg ->> 'maxPrice')::int then raise exception 'invalid_price'; end if;
  if not public.tradeable(me, p_item) then raise exception 'not_tradeable'; end if;
  update player_cosmetics set equipped = false where user_id = me and item_id = p_item;
  insert into market_listings (seller_id, item_id, serial, price)
    values (me, p_item, (select serial from player_cosmetics where user_id = me and item_id = p_item), p_price) returning id into lid;
  return lid;
exception when unique_violation then raise exception 'already_listed';
end $$;
grant execute on function public.list_for_sale(text, int) to authenticated;

create or replace function public.cancel_listing(p_id bigint) returns void
language sql security definer set search_path = public as $$
  update market_listings set status = 'cancelled' where id = p_id and seller_id = auth.uid() and status = 'open'
$$;
grant execute on function public.cancel_listing(bigint) to authenticated;

/** Buy from the Souk with Gems: the seller gets the price less the fee (as earned Gems); the item and its number move. */
create or replace function public.buy_listing(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); l market_listings; fee int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into l from market_listings where id = p_id for update;
  if l.id is null or l.status <> 'open' then raise exception 'not_open'; end if;
  if l.seller_id = me then raise exception 'own_listing'; end if;
  if exists (select 1 from player_cosmetics where user_id = me and item_id = l.item_id) then raise exception 'already_owned'; end if;
  fee := ceil(l.price * (engagement() -> 'market' ->> 'feePct')::numeric / 100)::int;
  perform public.gem_move(me, -l.price, 'market', 'Souk: ' || (public.eng_item(l.item_id) ->> 'name'), null);
  perform public.gem_move(l.seller_id, l.price - fee, 'market', 'Sold in the Souk: ' || (public.eng_item(l.item_id) ->> 'name'), 'souk:' || l.id);
  update market_listings set status = 'sold', buyer_id = me, sold_at = now() where id = p_id;
  perform public.move_item(l.seller_id, me, l.item_id, 'souk');
  return jsonb_build_object('item', l.item_id, 'serial', l.serial, 'gems', public.gem_total(me));
end $$;
grant execute on function public.buy_listing(bigint) to authenticated;

create or replace function public.souk() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'open', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'item', l.item_id, 'serial', l.serial, 'price', l.price, 'seller', p.username, 'mine', l.seller_id = auth.uid()) order by l.created_at desc)
                        from market_listings l join profiles p on p.id = l.seller_id where l.status = 'open'), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(jsonb_build_object('item', item_id, 'serial', serial, 'price', price, 'at', sold_at) order by sold_at desc)
                         from (select * from market_listings where status = 'sold' order by sold_at desc limit 40) s), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('item', c.item_id, 'serial', c.serial, 'tradeable', public.tradeable(c.user_id, c.item_id),
                         'listed', exists (select 1 from market_listings l where l.seller_id = c.user_id and l.item_id = c.item_id and l.status = 'open')))
                        from player_cosmetics c where c.user_id = auth.uid()
                         and (engagement() -> 'market' -> 'tradeable') ? (public.eng_item(c.item_id) ->> 'availability')), '[]'::jsonb),
    'trades', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'from', pf.username, 'to', pt.username, 'give', t.give_item, 'want', t.want_item, 'incoming', t.to_id = auth.uid()) order by t.id desc)
                          from trade_offers t join profiles pf on pf.id = t.from_id join profiles pt on pt.id = t.to_id
                         where t.status = 'open' and auth.uid() in (t.from_id, t.to_id)), '[]'::jsonb),
    'feePct', (engagement() -> 'market' ->> 'feePct')::int)
$$;
grant execute on function public.souk() to authenticated;

/** A friend's items that could be traded (for making an offer). */
create or replace function public.friend_tradeables(p_friend uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('item', c.item_id, 'serial', c.serial)), '[]'::jsonb)
    from player_cosmetics c where c.user_id = p_friend and public.friend_status(auth.uid(), p_friend) = 'friends' and public.tradeable(c.user_id, c.item_id)
$$;
grant execute on function public.friend_tradeables(uuid) to authenticated;

create or replace function public.offer_trade(p_to uuid, p_give text, p_want text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); tid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_to = me or public.friend_status(me, p_to) is distinct from 'friends' then raise exception 'friends_only'; end if;
  if not public.tradeable(me, p_give) or not public.tradeable(p_to, p_want) then raise exception 'not_tradeable'; end if;
  if exists (select 1 from player_cosmetics where user_id = me and item_id = p_want) or exists (select 1 from player_cosmetics where user_id = p_to and item_id = p_give) then raise exception 'already_owned'; end if;
  if (select count(*) from trade_offers where from_id = me and status = 'open') >= 10 then raise exception 'too_many_offers'; end if;
  insert into trade_offers (from_id, to_id, give_item, want_item) values (me, p_to, p_give, p_want) returning id into tid;
  return tid;
end $$;
grant execute on function public.offer_trade(uuid, text, text) to authenticated;

create or replace function public.answer_trade(p_id bigint, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); t trade_offers;
begin
  select * into t from trade_offers where id = p_id for update;
  if t.id is null or t.status <> 'open' then raise exception 'not_open'; end if;
  if me = t.from_id and not p_accept then update trade_offers set status = 'cancelled' where id = p_id; return; end if;
  if me <> t.to_id then raise exception 'not_yours'; end if;
  if not p_accept then update trade_offers set status = 'declined' where id = p_id; return; end if;
  if not public.tradeable(t.from_id, t.give_item) or not public.tradeable(t.to_id, t.want_item) then raise exception 'not_tradeable'; end if;
  update trade_offers set status = 'accepted' where id = p_id;
  perform public.move_item(t.from_id, t.to_id, t.give_item, 'trade');
  perform public.move_item(t.to_id, t.from_id, t.want_item, 'trade');
end $$;
grant execute on function public.answer_trade(bigint, boolean) to authenticated;

-- ---------------------------------------------------------------- creator codes (F-11)

create table if not exists public.creator_codes (
  code text primary key check (code = lower(code)),
  user_id uuid not null references public.profiles (id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.player_creator (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  code text not null references public.creator_codes (code),
  set_at timestamptz not null default now()
);
create table if not exists public.creator_payouts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  amount_aed numeric(12, 2) not null check (amount_aed > 0),
  note text,
  paid_by uuid,
  created_at timestamptz not null default now()
);
alter table public.creator_codes enable row level security;
alter table public.player_creator enable row level security;
alter table public.creator_payouts enable row level security;
drop policy if exists "see own creator code" on public.player_creator;
create policy "see own creator code" on public.player_creator for select using (user_id = auth.uid());
drop policy if exists "creators see own codes" on public.creator_codes;
create policy "creators see own codes" on public.creator_codes for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "creators see own payouts" on public.creator_payouts;
create policy "creators see own payouts" on public.creator_payouts for select using (user_id = auth.uid() or public.is_admin());

/** Support a creator: enter their code once. They earn a share of what you spend in real money from then on. */
create or replace function public.set_creator_code(p_code text) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c creator_codes;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into c from creator_codes where code = lower(trim(p_code)) and active;
  if c.code is null then raise exception 'unknown_code'; end if;
  if c.user_id = me then raise exception 'own_code'; end if;
  insert into player_creator (user_id, code) values (me, c.code) on conflict do nothing;
  if not found then raise exception 'already_set'; end if;
  return (select username from profiles where id = c.user_id);
end $$;
grant execute on function public.set_creator_code(text) to authenticated;

create or replace function public.creator_earned(p_creator uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(round(sum(pay.amount_aed) * (engagement() -> 'creators' ->> 'sharePct')::numeric / 100, 2), 0)
    from player_creator pc join creator_codes cc on cc.code = pc.code
    join payments pay on pay.user_id = pc.user_id and pay.status = 'paid' and pay.paid_at >= pc.set_at
   where cc.user_id = p_creator
$$;
revoke all on function public.creator_earned(uuid) from public, anon, authenticated;

create or replace function public.my_creator() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'supporting', (select jsonb_build_object('code', pc.code, 'creator', p.username) from player_creator pc join creator_codes cc on cc.code = pc.code join profiles p on p.id = cc.user_id where pc.user_id = auth.uid()),
    'myCodes', coalesce((select jsonb_agg(code) from creator_codes where user_id = auth.uid() and active), '[]'::jsonb),
    'supporters', (select count(*) from player_creator pc join creator_codes cc on cc.code = pc.code where cc.user_id = auth.uid()),
    'earnedAed', public.creator_earned(auth.uid()),
    'paidAed', coalesce((select sum(amount_aed) from creator_payouts where user_id = auth.uid()), 0),
    'sharePct', (engagement() -> 'creators' ->> 'sharePct')::int)
$$;
grant execute on function public.my_creator() to authenticated;

create or replace function public.admin_creators() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin(array['finance']);
  return coalesce((select jsonb_agg(jsonb_build_object('user', p.id, 'username', p.username, 'codes', (select jsonb_agg(code) from creator_codes c where c.user_id = p.id),
            'supporters', (select count(*) from player_creator pc join creator_codes cc on cc.code = pc.code where cc.user_id = p.id),
            'earned', public.creator_earned(p.id), 'paid', coalesce((select sum(amount_aed) from creator_payouts x where x.user_id = p.id), 0)))
           from profiles p where exists (select 1 from creator_codes c where c.user_id = p.id)), '[]'::jsonb);
end $$;
grant execute on function public.admin_creators() to authenticated;

create or replace function public.admin_add_creator_code(p_username text, p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid; c text := lower(trim(p_code));
begin
  perform require_admin(array['finance']);
  select id into u from profiles where lower(username) = lower(trim(p_username));
  if u is null then raise exception 'unknown_player'; end if;
  if c !~ '^[a-z0-9_]{3,20}$' then raise exception 'invalid_code'; end if;
  insert into creator_codes (code, user_id) values (c, u);
  perform log_audit('creator.code', c, jsonb_build_object('user', u));
exception when unique_violation then raise exception 'code_taken';
end $$;
grant execute on function public.admin_add_creator_code(text, text) to authenticated;

create or replace function public.admin_creator_payout(p_user uuid, p_amount numeric, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(array['finance']);
  insert into creator_payouts (user_id, amount_aed, note, paid_by) values (p_user, p_amount, p_note, auth.uid());
  perform log_audit('creator.payout', p_user::text, jsonb_build_object('amount', p_amount, 'note', p_note));
end $$;
grant execute on function public.admin_creator_payout(uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------- landmarks (M-12)

create table if not exists public.landmark_progress (
  user_id uuid not null references public.profiles (id) on delete cascade,
  landmark text not null,                 -- <city>/<landmark>
  stage int not null default 0,
  primary key (user_id, landmark)
);
alter table public.landmark_progress enable row level security;
drop policy if exists "landmarks are public" on public.landmark_progress;
create policy "landmarks are public" on public.landmark_progress for select using (true);

/** Build the next stage of a landmark with game AED; the last landmark of a city earns its Builder title. */
create or replace function public.build_landmark(p_city text, p_landmark text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'landmarks'; city jsonb; st int; step jsonb; lkey text := p_city || '/' || p_landmark; done boolean;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select c into city from jsonb_array_elements(cfg -> 'cities') c where c ->> 'id' = p_city;
  if city is null or not exists (select 1 from jsonb_array_elements(city -> 'landmarks') l where l ->> 'id' = p_landmark) then raise exception 'unknown_landmark'; end if;
  st := coalesce((select lp.stage from landmark_progress lp where lp.user_id = me and lp.landmark = lkey), 0);
  step := (cfg -> 'stages') -> st;
  if step is null then raise exception 'already_done'; end if;
  perform coin_move(me, -(step ->> 'aed')::bigint, 'spend', 'Building ' || p_landmark || ', stage ' || (st + 1), 'landmark:' || lkey || ':' || (st + 1));
  insert into landmark_progress (user_id, landmark, stage) values (me, lkey, st + 1)
    on conflict (user_id, landmark) do update set stage = excluded.stage;
  perform public.gem_move(me, (step ->> 'gems')::bigint, 'landmark', 'Landmark stage', 'landmark:' || lkey || ':' || (st + 1));
  done := (select count(*) from jsonb_array_elements(city -> 'landmarks') l
            where coalesce((select lp.stage from landmark_progress lp where lp.user_id = me and lp.landmark = p_city || '/' || (l ->> 'id')), 0) >= jsonb_array_length(cfg -> 'stages'))
          = jsonb_array_length(city -> 'landmarks');
  if done then perform public.grant_cosmetic(me, city ->> 'title', 'landmark:' || p_city); end if;
  return jsonb_build_object('stage', st + 1, 'gems', (step ->> 'gems')::int, 'cityDone', done);
end $$;
grant execute on function public.build_landmark(text, text) to authenticated;

create or replace function public.my_landmarks() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(landmark, stage), '{}'::jsonb) from landmark_progress where user_id = auth.uid()
$$;
grant execute on function public.my_landmarks() to authenticated;

-- ---------------------------------------------------------------- homes: likes and the home of the week (R-13)

create table if not exists public.home_likes (
  liker uuid not null references public.profiles (id) on delete cascade,
  owner uuid not null references public.profiles (id) on delete cascade,
  week int not null,
  created_at timestamptz not null default now(),
  primary key (liker, owner, week)
);
create index if not exists home_likes_owner on public.home_likes (owner, week);
alter table public.home_likes enable row level security;
drop policy if exists "home likes are public" on public.home_likes;
create policy "home likes are public" on public.home_likes for select using (true);

create or replace function public.like_home(p_owner uuid) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); w int := public.league_week(now());
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_owner = me or not public.has_home(p_owner) or public.social_blocked(me, p_owner) then raise exception 'invalid'; end if;
  insert into home_likes (liker, owner, week) values (me, p_owner, w) on conflict do nothing;
  if not found then raise exception 'already_liked'; end if;
  return (select count(*) from home_likes where owner = p_owner and week = w);
end $$;
grant execute on function public.like_home(uuid) to authenticated;

create or replace function public.home_likes_info(p_owner uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('hasHome', public.has_home(p_owner),
    'week', (select count(*) from home_likes where owner = p_owner and week = public.league_week(now())),
    'total', (select count(*) from home_likes where owner = p_owner),
    'liked', exists (select 1 from home_likes where owner = p_owner and liker = auth.uid() and week = public.league_week(now())))
$$;
grant execute on function public.home_likes_info(uuid) to authenticated;

create or replace function public.homes_of_the_week(p_limit int default 5) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'look', p.citizen -> 'look', 'likes', t.n) order by t.n desc), '[]'::jsonb)
    from (select owner, count(*) n from home_likes where week = public.league_week(now()) group by owner order by n desc limit least(coalesce(p_limit, 5), 20)) t
    join profiles p on p.id = t.owner where not off_leaderboard(p.id)
$$;
grant execute on function public.homes_of_the_week(int) to authenticated;

-- ---------------------------------------------------------------- comeback reward (SO-7) and the invite ladder (SO-8)

create or replace function public.comeback_reward() returns trigger
language plpgsql security definer set search_path = public as $$
declare prev int; cfg jsonb := engagement() -> 'comeback';
begin
  select max(day) into prev from login_days where user_id = new.user_id and day < new.day;
  if prev is not null and new.day - prev > (cfg ->> 'awayDays')::int then
    perform public.gem_move(new.user_id, (cfg ->> 'gems')::bigint, 'comeback', 'Welcome back!', 'comeback:' || new.day);
  end if;
  return new;
end $$;
drop trigger if exists comeback_reward on public.login_days;
create trigger comeback_reward after insert on public.login_days for each row execute function public.comeback_reward();

create table if not exists public.referral_rungs (
  user_id uuid not null references public.profiles (id) on delete cascade,
  n int not null,
  created_at timestamptz not null default now(),
  primary key (user_id, n)
);
alter table public.referral_rungs enable row level security;
drop policy if exists "see own rungs" on public.referral_rungs;
create policy "see own rungs" on public.referral_rungs for select using (user_id = auth.uid());

create or replace function public.my_referral_ladder() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('joined', (select count(*) from social_rewards where user_id = auth.uid() and kind = 'signup'),
    'rungs', engagement() -> 'referralLadder',
    'claimed', coalesce((select jsonb_agg(n) from referral_rungs where user_id = auth.uid()), '[]'::jsonb))
$$;
grant execute on function public.my_referral_ladder() to authenticated;

create or replace function public.claim_referral_rung(p_n int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select x into r from jsonb_array_elements(engagement() -> 'referralLadder') x where (x ->> 'n')::int = p_n;
  if r is null then raise exception 'invalid'; end if;
  if (select count(*) from social_rewards where user_id = me and kind = 'signup') < p_n then raise exception 'not_done'; end if;
  insert into referral_rungs (user_id, n) values (me, p_n) on conflict do nothing;
  if not found then raise exception 'already_claimed'; end if;
  perform public.gem_move(me, (r ->> 'gems')::bigint, 'referral', 'Invite ladder: ' || p_n || ' friends', 'rung:' || p_n);
  perform public.grant_cosmetic(me, r ->> 'item', 'referral');
  return r;
end $$;
grant execute on function public.claim_referral_rung(int) to authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement & monetisation config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (generated by scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); bought AED never counts on Richest (G-5).","gemPacks":[{"id":"handful","name":"Handful of Gems","gems":100,"bonus":0,"priceAed":4.99},{"id":"pouch","name":"Pouch of Gems","gems":400,"bonus":20,"priceAed":18.99},{"id":"bag","name":"Bag of Gems","gems":800,"bonus":80,"priceAed":36.99,"tag":"Popular"},{"id":"chest","name":"Chest of Gems","gems":1600,"bonus":250,"priceAed":74.99},{"id":"vault","name":"Vault of Gems","gems":4000,"bonus":800,"priceAed":184.99,"tag":"Best value"}],"firstPurchaseDouble":true,"starter":{"name":"Starter Pack","priceAed":4.99,"gems":300,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":1200,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":1500,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":100,"aed":50000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":1400,"availability":"rotation","look":{"color":"#d4af37"}},"emote:shop:applause":{"name":"Applause","rarity":"common","gems":80,"availability":"always","look":{"clip":"clap","fx":"👏"},"aed":30000},"emote:shop:salute":{"name":"Salute","rarity":"common","gems":80,"availability":"always","look":{"clip":"wave","fx":"🫡"},"aed":30000},"emote:shop:hearts":{"name":"Hearts","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"💖"}},"emote:shop:dabke":{"name":"Dabke","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"dance","fx":"🪘"}},"emote:shop:toast":{"name":"Mocktail toast","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"🥤"}},"emote:shop:khaleeji":{"name":"Khaleeji hair dance","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"dance","fx":"💃"}},"emote:shop:fireworks":{"name":"Fireworks","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"clap","fx":"🎆"}},"emote:shop:moneyrain":{"name":"Make it rain","rarity":"legendary","gems":1200,"availability":"rotation","look":{"clip":"clap","fx":"💸"}},"title:s2:bargain":{"name":"Bargain Hunter","rarity":"common","gems":0,"availability":"season","season":"s2"},"title:s2:shopper":{"name":"Festival Shopper","rarity":"rare","gems":0,"availability":"season","season":"s2"},"title:s2:royalty":{"name":"Mall Royalty","rarity":"epic","gems":0,"availability":"season","season":"s2"},"title:s2:legend":{"name":"Festival Legend","rarity":"legendary","gems":0,"availability":"season","season":"s2"},"tag:s2:lights":{"name":"Festival Lights tag","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#f472b6,#facc15)","fg":"#3b0764"}},"tag:s2:shopper":{"name":"Big Shopper tag","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#7c3aed,#db2777)","fg":"#ffffff"}},"tag:s2:gold":{"name":"Festival Gold tag","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#fef08a,#f59e0b,#be185d)","fg":"#3b0764","shine":true}},"frame:s2:confetti":{"name":"Confetti frame","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"color":"#ec4899"}},"frame:s2:lantern":{"name":"Lantern frame","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#f59e0b"}},"frame:s2:fireworks":{"name":"Festival Fireworks frame","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"color":"#a855f7","shine":true}},"emote:s2:bags":{"name":"Shopping spree","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🛍️"}},"emote:s2:confetti":{"name":"Confetti pop","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"clip":"clap","fx":"🎊"}},"emote:s2:spin":{"name":"Fireworks spin","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🎇"}},"paint:s2:magenta":{"name":"Festival Magenta paint","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#c026d3"}},"frame:album:a1":{"name":"Album Master frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#22d3ee","shine":true}},"badge:live:nd-2026":{"name":"National Day 2026 badge","rarity":"epic","gems":0,"availability":"reward"},"badge:live:ny-2027":{"name":"New Year 2027 badge","rarity":"epic","gems":0,"availability":"reward"},"frame:ltd:falcon":{"name":"Golden Falcon frame","rarity":"legendary","gems":2000,"availability":"limited","supply":100,"look":{"color":"#eab308","shine":true}},"tag:ltd:founder":{"name":"Founders tag","rarity":"legendary","gems":1500,"availability":"limited","supply":250,"look":{"bg":"linear-gradient(90deg,#0f172a,#334155,#eab308)","fg":"#fde68a","shine":true}},"paint:ltd:goldchrome":{"name":"Gold Chrome paint","rarity":"legendary","gems":3000,"availability":"limited","supply":50,"look":{"color":"#e6be8a"}},"emote:ltd:yacht":{"name":"Yacht wave","rarity":"legendary","gems":1800,"availability":"limited","supply":150,"look":{"clip":"wave","fx":"🛥️"}},"badge:ref:1":{"name":"First Invite badge","rarity":"rare","gems":0,"availability":"reward"},"frame:ref:3":{"name":"Connector frame","rarity":"epic","gems":0,"availability":"reward","look":{"color":"#25d366"}},"title:ref:10":{"name":"City Connector","rarity":"epic","gems":0,"availability":"reward"},"tag:ref:25":{"name":"Dubai Ambassador tag","rarity":"legendary","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#065f46,#25d366,#facc15)","fg":"#ffffff","shine":true}},"title:build:dubai":{"name":"Builder of Dubai","rarity":"epic","gems":0,"availability":"reward"},"title:build:abu-dhabi":{"name":"Builder of Abu Dhabi","rarity":"epic","gems":0,"availability":"reward"},"title:build:doha":{"name":"Builder of Doha","rarity":"epic","gems":0,"availability":"reward"}},"dailyLogin":{"cycle":[{"gems":5,"xp":15},{"aed":5000,"xp":15},{"gems":10,"xp":15},{"aed":10000,"xp":15},{"gems":15,"xp":15},{"aed":20000,"xp":15},{"gems":40,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"gems":100,"item":"tag:shop:streak-30"},"60":{"gems":200,"item":"title:shop:devoted"},"100":{"gems":500,"item":"frame:shop:century"}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":15,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":20,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":15,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":20,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":10,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":15,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":10,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":15,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":10,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":15,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":20,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":10,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":20,"xp":60}]},"seasonPass":{"s2":{"tiers":100,"xpPerTier":60,"passGems":950,"skipGems":150,"maxSkips":25,"free":[{"tier":3,"gems":5},{"tier":6,"aed":20000},{"tier":9,"gems":5},{"tier":12,"aed":20000},{"tier":15,"item":"title:s2:bargain"},{"tier":18,"gems":5},{"tier":21,"aed":20000},{"tier":24,"gems":5},{"tier":27,"aed":20000},{"tier":30,"item":"tag:s2:lights"},{"tier":33,"gems":5},{"tier":36,"aed":20000},{"tier":39,"gems":5},{"tier":42,"aed":20000},{"tier":45,"item":"frame:s2:confetti"},{"tier":48,"gems":5},{"tier":51,"aed":20000},{"tier":54,"gems":5},{"tier":57,"aed":20000},{"tier":60,"item":"emote:s2:bags"},{"tier":63,"gems":5},{"tier":66,"aed":20000},{"tier":69,"gems":5},{"tier":72,"aed":20000},{"tier":75,"item":"title:s2:shopper"},{"tier":78,"gems":5},{"tier":81,"aed":20000},{"tier":84,"gems":5},{"tier":87,"aed":20000},{"tier":90,"item":"emote:shop:applause"},{"tier":93,"gems":5},{"tier":96,"aed":20000},{"tier":99,"gems":5}],"premium":[{"tier":1,"aed":25000},{"tier":2,"aed":25000},{"tier":3,"gems":20},{"tier":4,"aed":25000},{"tier":5,"gems":50},{"tier":6,"gems":20},{"tier":7,"aed":25000},{"tier":8,"aed":25000},{"tier":9,"gems":20},{"tier":10,"item":"frame:s2:lantern"},{"tier":11,"aed":25000},{"tier":12,"gems":20},{"tier":13,"aed":25000},{"tier":14,"aed":25000},{"tier":15,"gems":50},{"tier":16,"aed":25000},{"tier":17,"aed":25000},{"tier":18,"gems":20},{"tier":19,"aed":25000},{"tier":20,"item":"title:s2:royalty"},{"tier":21,"gems":20},{"tier":22,"aed":25000},{"tier":23,"aed":25000},{"tier":24,"gems":20},{"tier":25,"gems":50},{"tier":26,"aed":25000},{"tier":27,"gems":20},{"tier":28,"aed":25000},{"tier":29,"aed":25000},{"tier":30,"item":"emote:s2:confetti"},{"tier":31,"aed":25000},{"tier":32,"aed":25000},{"tier":33,"gems":20},{"tier":34,"aed":25000},{"tier":35,"gems":50},{"tier":36,"gems":20},{"tier":37,"aed":25000},{"tier":38,"aed":25000},{"tier":39,"gems":20},{"tier":40,"item":"tag:s2:shopper"},{"tier":41,"aed":25000},{"tier":42,"gems":20},{"tier":43,"aed":25000},{"tier":44,"aed":25000},{"tier":45,"gems":50},{"tier":46,"aed":25000},{"tier":47,"aed":25000},{"tier":48,"gems":20},{"tier":49,"aed":25000},{"tier":50,"item":"paint:s2:magenta"},{"tier":51,"gems":20},{"tier":52,"aed":25000},{"tier":53,"aed":25000},{"tier":54,"gems":20},{"tier":55,"gems":50},{"tier":56,"aed":25000},{"tier":57,"gems":20},{"tier":58,"aed":25000},{"tier":59,"aed":25000},{"tier":60,"item":"emote:s2:spin"},{"tier":61,"aed":25000},{"tier":62,"aed":25000},{"tier":63,"gems":20},{"tier":64,"aed":25000},{"tier":65,"gems":50},{"tier":66,"gems":20},{"tier":67,"aed":25000},{"tier":68,"aed":25000},{"tier":69,"gems":20},{"tier":70,"item":"title:s2:legend"},{"tier":71,"aed":25000},{"tier":72,"gems":20},{"tier":73,"aed":25000},{"tier":74,"aed":25000},{"tier":75,"gems":50},{"tier":76,"aed":25000},{"tier":77,"aed":25000},{"tier":78,"gems":20},{"tier":79,"aed":25000},{"tier":80,"item":"tag:s2:gold"},{"tier":81,"gems":20},{"tier":82,"aed":25000},{"tier":83,"aed":25000},{"tier":84,"gems":20},{"tier":85,"gems":50},{"tier":86,"aed":25000},{"tier":87,"gems":20},{"tier":88,"aed":25000},{"tier":89,"aed":25000},{"tier":90,"item":"emote:shop:khaleeji"},{"tier":91,"aed":25000},{"tier":92,"aed":25000},{"tier":93,"gems":20},{"tier":94,"aed":25000},{"tier":95,"gems":50},{"tier":96,"gems":20},{"tier":97,"aed":25000},{"tier":98,"aed":25000},{"tier":99,"gems":20},{"tier":100,"item":"frame:s2:fireworks"}]}},"gifting":{"friendsOnly":true,"noteMax":80},"energy":{"cap":50,"overfillCap":200,"regenMinutes":6,"start":50},"album":{"id":"a1","name":"Dubai Life Album · Season 2","starts":"2026-11-30T00:00:00Z","ends":"2027-02-08T05:00:00Z","packSize":4,"starWeights":{"1":60,"2":25,"3":10,"4":4,"5":1},"goldTradeWindows":[["2026-12-19T05:00:00Z","2026-12-21T19:00:00Z"],["2027-01-23T05:00:00Z","2027-01-25T19:00:00Z"]],"sendsPerDay":10,"packsFrom":{"login":1,"weeklyQuest":1,"cafeOrdersEvery":3,"firstHelpOfDay":1},"setReward":{"gems":15,"aed":20000},"albumReward":{"gems":200,"item":"frame:album:a1"},"sets":[{"id":"landmarks","name":"Landmarks","icon":"🏙️","stickers":[{"id":"landmarks-1","name":"Dubai Fountain","stars":1},{"id":"landmarks-2","name":"Jumeirah Mosque","stars":1},{"id":"landmarks-3","name":"Al Fahidi wind towers","stars":1},{"id":"landmarks-4","name":"Dubai Frame","stars":1},{"id":"landmarks-5","name":"Ain Dubai","stars":2},{"id":"landmarks-6","name":"Atlantis The Palm","stars":2},{"id":"landmarks-7","name":"Museum of the Future","stars":3},{"id":"landmarks-8","name":"Burj Al Arab","stars":4},{"id":"landmarks-9","name":"Burj Khalifa","stars":5}]},{"id":"cars","name":"Cars","icon":"🏎️","stickers":[{"id":"cars-1","name":"Classic 4x4","stars":1},{"id":"cars-2","name":"Convertible","stars":1},{"id":"cars-3","name":"Dune buggy","stars":1},{"id":"cars-4","name":"Luxury SUV","stars":1},{"id":"cars-5","name":"Limousine","stars":2},{"id":"cars-6","name":"Rally car","stars":2},{"id":"cars-7","name":"Electric hypercar","stars":3},{"id":"cars-8","name":"Police supercar","stars":4},{"id":"cars-9","name":"Gold sports car","stars":5}]},{"id":"travel","name":"Travel","icon":"✈️","stickers":[{"id":"travel-1","name":"Boarding pass","stars":1},{"id":"travel-2","name":"Passport stamp","stars":1},{"id":"travel-3","name":"Window seat","stars":1},{"id":"travel-4","name":"Baggage belt","stars":1},{"id":"travel-5","name":"Duty free bag","stars":2},{"id":"travel-6","name":"Control tower","stars":2},{"id":"travel-7","name":"Airport lounge","stars":3},{"id":"travel-8","name":"Jumbo jet","stars":4},{"id":"travel-9","name":"First class suite","stars":5}]},{"id":"souks","name":"Souks","icon":"🧺","stickers":[{"id":"souks-1","name":"Spice Souk","stars":1},{"id":"souks-2","name":"Textile Souk","stars":1},{"id":"souks-3","name":"Lanterns","stars":1},{"id":"souks-4","name":"Saffron","stars":1},{"id":"souks-5","name":"Abra ride","stars":2},{"id":"souks-6","name":"Perfume Souk","stars":2},{"id":"souks-7","name":"Carpet seller","stars":3},{"id":"souks-8","name":"Dhow","stars":4},{"id":"souks-9","name":"Gold Souk","stars":5}]},{"id":"desert","name":"Desert","icon":"🐪","stickers":[{"id":"desert-1","name":"Dunes","stars":1},{"id":"desert-2","name":"Henna","stars":1},{"id":"desert-3","name":"Sandboarding","stars":1},{"id":"desert-4","name":"Desert camp","stars":1},{"id":"desert-5","name":"Camel","stars":2},{"id":"desert-6","name":"Desert rose","stars":2},{"id":"desert-7","name":"Oryx","stars":3},{"id":"desert-8","name":"Stargazing","stars":4},{"id":"desert-9","name":"Falcon","stars":5}]},{"id":"nights","name":"Night life","icon":"🪩","stickers":[{"id":"nights-1","name":"Neon sign","stars":1},{"id":"nights-2","name":"Mocktail","stars":1},{"id":"nights-3","name":"Late-night shawarma","stars":1},{"id":"nights-4","name":"Karaoke","stars":1},{"id":"nights-5","name":"Dance floor","stars":2},{"id":"nights-6","name":"DJ booth","stars":2},{"id":"nights-7","name":"Laser show","stars":3},{"id":"nights-8","name":"VIP table","stars":4},{"id":"nights-9","name":"Rooftop lounge","stars":5}]},{"id":"food","name":"Food","icon":"🍢","stickers":[{"id":"food-1","name":"Karak","stars":1},{"id":"food-2","name":"Dates","stars":1},{"id":"food-3","name":"Manakish","stars":1},{"id":"food-4","name":"Shawarma","stars":1},{"id":"food-5","name":"Luqaimat","stars":2},{"id":"food-6","name":"Biryani","stars":2},{"id":"food-7","name":"Machboos","stars":3},{"id":"food-8","name":"Kunafa","stars":4},{"id":"food-9","name":"Camel milk ice cream","stars":5}]},{"id":"family","name":"Families","icon":"👨‍👩‍👧","stickers":[{"id":"family-1","name":"School run","stars":1},{"id":"family-2","name":"Family picnic","stars":1},{"id":"family-3","name":"Family car","stars":1},{"id":"family-4","name":"Birthday cake","stars":1},{"id":"family-5","name":"Eid gifts","stars":2},{"id":"family-6","name":"Grandma's majlis","stars":2},{"id":"family-7","name":"New baby","stars":3},{"id":"family-8","name":"Twins","stars":4},{"id":"family-9","name":"Wedding","stars":5}]},{"id":"beach","name":"Beach","icon":"🏖️","stickers":[{"id":"beach-1","name":"Seashell","stars":1},{"id":"beach-2","name":"Sandcastle","stars":1},{"id":"beach-3","name":"Paddle board","stars":1},{"id":"beach-4","name":"Lifeguard tower","stars":1},{"id":"beach-5","name":"Kite Beach","stars":2},{"id":"beach-6","name":"Jet ski","stars":2},{"id":"beach-7","name":"Beach club","stars":3},{"id":"beach-8","name":"JBR beach","stars":4},{"id":"beach-9","name":"Sunset","stars":5}]},{"id":"festival","name":"Shopping Festival","icon":"🛍️","stickers":[{"id":"festival-1","name":"Shopping bags","stars":1},{"id":"festival-2","name":"Sale sign","stars":1},{"id":"festival-3","name":"Gift wrap","stars":1},{"id":"festival-4","name":"Sneakers","stars":1},{"id":"festival-5","name":"Perfume","stars":2},{"id":"festival-6","name":"Mall fountain","stars":2},{"id":"festival-7","name":"Festival lights","stars":3},{"id":"festival-8","name":"Designer bag","stars":4},{"id":"festival-9","name":"Gold necklace","stars":5}]},{"id":"sports","name":"Sports","icon":"⚽","stickers":[{"id":"sports-1","name":"Gym","stars":1},{"id":"sports-2","name":"Padel","stars":1},{"id":"sports-3","name":"Football","stars":1},{"id":"sports-4","name":"Cricket","stars":1},{"id":"sports-5","name":"Golf","stars":2},{"id":"sports-6","name":"Marathon","stars":2},{"id":"sports-7","name":"Boxing","stars":3},{"id":"sports-8","name":"Horse racing","stars":4},{"id":"sports-9","name":"Camel racing","stars":5}]},{"id":"abudhabi","name":"Abu Dhabi","icon":"🕌","stickers":[{"id":"abudhabi-1","name":"Corniche","stars":1},{"id":"abudhabi-2","name":"Mangroves","stars":1},{"id":"abudhabi-3","name":"Saadiyat beach","stars":1},{"id":"abudhabi-4","name":"Theme park","stars":1},{"id":"abudhabi-5","name":"Falcon hospital","stars":2},{"id":"abudhabi-6","name":"Yas track","stars":2},{"id":"abudhabi-7","name":"Qasr Al Watan","stars":3},{"id":"abudhabi-8","name":"Louvre dome","stars":4},{"id":"abudhabi-9","name":"Grand Mosque","stars":5}]},{"id":"doha","name":"Doha","icon":"🇶🇦","stickers":[{"id":"doha-1","name":"Corniche walk","stars":1},{"id":"doha-2","name":"Dhow harbour","stars":1},{"id":"doha-3","name":"Katara","stars":1},{"id":"doha-4","name":"Stadium","stars":1},{"id":"doha-5","name":"Desert sea","stars":2},{"id":"doha-6","name":"The Pearl","stars":2},{"id":"doha-7","name":"Doha skyline","stars":3},{"id":"doha-8","name":"Souq Waqif","stars":4},{"id":"doha-9","name":"Museum of Islamic Art","stars":5}]},{"id":"homes","name":"Homes","icon":"🏡","stickers":[{"id":"homes-1","name":"House keys","stars":1},{"id":"homes-2","name":"Studio flat","stars":1},{"id":"homes-3","name":"Balcony view","stars":1},{"id":"homes-4","name":"Majlis","stars":1},{"id":"homes-5","name":"Smart home","stars":2},{"id":"homes-6","name":"Pool","stars":2},{"id":"homes-7","name":"Villa","stars":3},{"id":"homes-8","name":"Penthouse","stars":4},{"id":"homes-9","name":"Mansion","stars":5}]},{"id":"careers","name":"Careers","icon":"💼","stickers":[{"id":"careers-1","name":"Barista","stars":1},{"id":"careers-2","name":"Office tower","stars":1},{"id":"careers-3","name":"Chef","stars":1},{"id":"careers-4","name":"Real estate agent","stars":1},{"id":"careers-5","name":"Doctor","stars":2},{"id":"careers-6","name":"Lawyer","stars":2},{"id":"careers-7","name":"Tech startup","stars":3},{"id":"careers-8","name":"Pilot","stars":4},{"id":"careers-9","name":"Influencer","stars":5}]},{"id":"learning","name":"Learning","icon":"🎓","stickers":[{"id":"learning-1","name":"Book","stars":1},{"id":"learning-2","name":"Library","stars":1},{"id":"learning-3","name":"Arabic lesson","stars":1},{"id":"learning-4","name":"Coding class","stars":1},{"id":"learning-5","name":"Science lab","stars":2},{"id":"learning-6","name":"Driving licence","stars":2},{"id":"learning-7","name":"Diploma","stars":3},{"id":"learning-8","name":"Graduation cap","stars":4},{"id":"learning-9","name":"Scholarship","stars":5}]},{"id":"love","name":"Love","icon":"💞","stickers":[{"id":"love-1","name":"Roses","stars":1},{"id":"love-2","name":"Love letter","stars":1},{"id":"love-3","name":"First date","stars":1},{"id":"love-4","name":"Dinner for two","stars":1},{"id":"love-5","name":"Dance","stars":2},{"id":"love-6","name":"Engagement party","stars":2},{"id":"love-7","name":"Proposal ring","stars":3},{"id":"love-8","name":"Honeymoon","stars":4},{"id":"love-9","name":"Anniversary","stars":5}]},{"id":"money","name":"Money","icon":"💰","stickers":[{"id":"money-1","name":"Wallet","stars":1},{"id":"money-2","name":"Bank card","stars":1},{"id":"money-3","name":"Savings jar","stars":1},{"id":"money-4","name":"Payday","stars":1},{"id":"money-5","name":"Piggy bank","stars":2},{"id":"money-6","name":"Stock chart","stars":2},{"id":"money-7","name":"Cash drop","stars":3},{"id":"money-8","name":"Gold bar","stars":4},{"id":"money-9","name":"Diamond","stars":5}]},{"id":"seasons","name":"Seasons","icon":"🌙","stickers":[{"id":"seasons-1","name":"Fog morning","stars":1},{"id":"seasons-2","name":"Rain day","stars":1},{"id":"seasons-3","name":"Winter breeze","stars":1},{"id":"seasons-4","name":"Summer heat","stars":1},{"id":"seasons-5","name":"Diwali lights","stars":2},{"id":"seasons-6","name":"Ramadan lantern","stars":2},{"id":"seasons-7","name":"Eid moon","stars":3},{"id":"seasons-8","name":"National Day flag","stars":4},{"id":"seasons-9","name":"New Year fireworks","stars":5}]},{"id":"legends","name":"Legends","icon":"👑","stickers":[{"id":"legends-1","name":"City star","stars":1},{"id":"legends-2","name":"Party legend","stars":1},{"id":"legends-3","name":"Big giver","stars":1},{"id":"legends-4","name":"Marathon medal","stars":1},{"id":"legends-5","name":"Champion belt","stars":2},{"id":"legends-6","name":"Richest trophy","stars":2},{"id":"legends-7","name":"Top user crown","stars":3},{"id":"legends-8","name":"Golden visa","stars":4},{"id":"legends-9","name":"Dubai Life legend","stars":5}]}]},"help":{"energyPerHelp":5,"helpsPerRequest":3,"requestEveryHours":8,"helperGems":2,"helperDailyCap":5},"crash":{"pctOfCash":2,"maxAed":20000,"perTargetPerDay":1,"receivedPerDay":3,"shieldCap":3,"shieldEveryHours":24,"friendsOnly":true},"cafe":{"board":{"cols":7,"rows":9},"chains":{"drinks":{"name":"Drinks","generator":"Tea kettle","items":["Tea leaves","Cup of tea","Karak","Saffron karak","Karak flask","Karak tray","Tea set","Golden tea service"],"icons":["🌿","🍵","☕","🧡","🫖","🍶","🫖✨","🏆"]},"bakery":{"name":"Bakery","generator":"Oven","items":["Flour","Dough","Khubz","Manakish","Cheese manakish","Zaatar platter","Bakery basket","Festival bread tower"],"icons":["🌾","🥣","🫓","🍕","🧀","🍽️","🧺","🗼"]},"sweets":{"name":"Sweets","generator":"Sweet stand","items":["Dates","Date pair","Luqaimat","Kunafa slice","Kunafa tray","Baklava box","Sweets platter","Royal sweets tower"],"icons":["🌴","🟤","🍩","🍰","🥮","🎁","🍬","👑"]}},"generatorCharges":12,"rechargeMinutes":30,"skipGemsPer10Min":1,"freeSlots":6,"maxSlots":12,"slotGems":30,"orderAedPerTap":800,"orderStarsByLevel":[1,1,1,1,2,2,3,3],"energyCheckPct":80,"piggy":{"gemsPerOrder":2,"cap":300,"priceAed":9.99,"minToBreak":60},"bubble":{"gemsPerLevel":5,"fromLevel":4},"scenes":[1,1,1,1,2,1,1,2,2,3,1,1,2,1,2,2,2,2,3,3],"renovation":[{"id":"floor","name":"Floor","cost":2,"options":["Sandstone tiles","Marble","Patterned mosaic"]},{"id":"counter","name":"Counter","cost":2,"options":["Wooden counter","Brass counter","Turquoise tiles"]},{"id":"lights","name":"Lights","cost":3,"options":["Lanterns","Neon sign","Crystal chandelier"]},{"id":"seating","name":"Seating","cost":3,"options":["Floor cushions","Cafe stools","Velvet sofas"]},{"id":"sign","name":"Sign","cost":3,"options":["Hand-painted sign","Gold letters","Neon script"]},{"id":"plants","name":"Plants","cost":2,"options":["Date palms","Jasmine","Desert succulents"]},{"id":"terrace","name":"Terrace","cost":4,"options":["Creek view deck","Rooftop terrace","Garden courtyard"]}]},"vip":{"monthlyGems":300,"storeDiscountPct":10},"crews":{"maxMembers":30,"nameMax":24,"createAed":100000,"chatMax":300,"badges":["🦅","🐪","🌴","🏙️","💎","🔥","⚡","👑","🌙","⭐","🏎️","🛥️"],"warPrizes":[100,60,40],"build":{"names":["Beach club","Desert camp","Rooftop lounge","Dhow restaurant"],"milestones":[{"energy":100,"gems":10},{"energy":300,"gems":20},{"energy":600,"gems":30},{"energy":1000,"gems":50}]}},"tournaments":[{"id":"t20261205","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-05T05:00:00Z","ends":"2026-12-06T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261212","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2026-12-12T05:00:00Z","ends":"2026-12-13T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261219","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2026-12-19T05:00:00Z","ends":"2026-12-20T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261226","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-26T05:00:00Z","ends":"2026-12-27T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270102","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-02T05:00:00Z","ends":"2027-01-03T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270109","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-09T05:00:00Z","ends":"2027-01-10T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270116","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-01-16T05:00:00Z","ends":"2027-01-17T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270123","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-23T05:00:00Z","ends":"2027-01-24T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270130","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-30T05:00:00Z","ends":"2027-01-31T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270206","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-02-06T05:00:00Z","ends":"2027-02-07T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]}],"boosts":[{"id":"cafe-evening","label":"Double café rewards","kind":"cafe","x":2,"days":[1,3,5],"hourGst":20,"minutes":30}],"liveEvents":[{"id":"nd-2026","name":"National Day air show","fx":"🇦🇪","starts":"2026-12-02T14:00:00Z","ends":"2026-12-02T17:00:00Z","gems":25,"item":"badge:live:nd-2026"},{"id":"ny-2027","name":"New Year fireworks","fx":"🎆","starts":"2026-12-31T19:30:00Z","ends":"2026-12-31T21:30:00Z","gems":50,"item":"badge:live:ny-2027"}],"market":{"feePct":30,"holdHours":24,"minPrice":10,"maxPrice":100000,"tradeable":["always","rotation","limited","ugc"]},"creators":{"sharePct":5},"ugc":{"tagPriceGems":300,"creatorPct":10,"maxPending":3,"nameMax":24},"landmarks":{"stages":[{"aed":20000,"gems":10},{"aed":50000,"gems":15},{"aed":100000,"gems":20},{"aed":200000,"gems":30},{"aed":400000,"gems":50}],"cities":[{"id":"dubai","name":"Dubai","title":"title:build:dubai","landmarks":[{"id":"burj","name":"Burj Khalifa","icon":"🏙️"},{"id":"frame","name":"Dubai Frame","icon":"🖼️"},{"id":"future","name":"Museum of the Future","icon":"🔮"}]},{"id":"abu-dhabi","name":"Abu Dhabi","title":"title:build:abu-dhabi","landmarks":[{"id":"mosque","name":"Grand Mosque","icon":"🕌"},{"id":"louvre","name":"Louvre dome","icon":"🏛️"}]},{"id":"doha","name":"Doha","title":"title:build:doha","landmarks":[{"id":"mia","name":"Museum of Islamic Art","icon":"🏺"},{"id":"souq","name":"Souq Waqif","icon":"🏮"}]}]},"homeLikes":{"perOwnerPerWeek":1},"comeback":{"awayDays":7,"gems":50},"referralLadder":[{"n":1,"gems":20,"item":"badge:ref:1"},{"n":3,"gems":50,"item":"frame:ref:3"},{"n":10,"gems":150,"item":"title:ref:10"},{"n":25,"gems":400,"item":"tag:ref:25"}]}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
