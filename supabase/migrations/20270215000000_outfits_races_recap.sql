-- Engagement, the items left from the first five phases: saved outfits (5 slots free, more for Gems), café races (GH-13:
-- groups of 5 race to serve 10 orders), the café event track (GH-11: milestones for orders served during an event),
-- the season recap (F-14), a daily cap on engagement pushes (N-2), locking purchases after a chargeback (S-10) and
-- private parties (R-7: kept off Gram's live list for Gems). Config: engagement.json → outfits, cafeRace, cafeEvents,
-- push, privateParty.

-- ---------------------------------------------------------------- saved outfits

create table if not exists public.saved_looks (
  user_id uuid not null references public.profiles (id) on delete cascade,
  slot int not null check (slot >= 0),
  name text not null,
  look jsonb not null,
  worn jsonb not null default '[]'::jsonb,
  saved_at timestamptz not null default now(),
  primary key (user_id, slot)
);
create table if not exists public.look_slots (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  extra int not null default 0 check (extra >= 0)
);
alter table public.saved_looks enable row level security;
alter table public.look_slots enable row level security;
drop policy if exists "see own looks" on public.saved_looks;
create policy "see own looks" on public.saved_looks for select using (user_id = auth.uid());
drop policy if exists "see own look slots" on public.look_slots;
create policy "see own look slots" on public.look_slots for select using (user_id = auth.uid());

create or replace function public.look_slot_count(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select (engagement() -> 'outfits' ->> 'freeSlots')::int + coalesce((select extra from look_slots where user_id = p_user), 0)
$$;

create or replace function public.my_looks() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('slots', public.look_slot_count(auth.uid()), 'max', (engagement() -> 'outfits' ->> 'maxSlots')::int,
    'slotGems', (engagement() -> 'outfits' ->> 'slotGems')::int,
    'looks', coalesce((select jsonb_agg(jsonb_build_object('slot', slot, 'name', name, 'look', look, 'worn', worn) order by slot) from saved_looks where user_id = auth.uid()), '[]'::jsonb))
$$;
grant execute on function public.my_looks() to authenticated;

create or replace function public.save_look(p_slot int, p_name text, p_look jsonb, p_worn jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nm text := left(trim(coalesce(p_name, '')), (engagement() -> 'outfits' ->> 'nameMax')::int);
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_slot < 0 or p_slot >= public.look_slot_count(me) then raise exception 'no_slot'; end if;
  if jsonb_typeof(p_look) <> 'object' or length(p_look::text) > 4000 or length(coalesce(p_worn, '[]'::jsonb)::text) > 4000 then raise exception 'invalid'; end if;
  insert into saved_looks (user_id, slot, name, look, worn) values (me, p_slot, coalesce(nullif(nm, ''), 'Outfit ' || (p_slot + 1)), p_look, coalesce(p_worn, '[]'::jsonb))
    on conflict (user_id, slot) do update set name = excluded.name, look = excluded.look, worn = excluded.worn, saved_at = now();
end $$;
grant execute on function public.save_look(int, text, jsonb, jsonb) to authenticated;

create or replace function public.delete_look(p_slot int) returns void
language sql security definer set search_path = public as $$ delete from saved_looks where user_id = auth.uid() and slot = p_slot $$;
grant execute on function public.delete_look(int) to authenticated;

create or replace function public.buy_look_slot() returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'outfits'; price bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.look_slot_count(me) >= (cfg ->> 'maxSlots')::int then raise exception 'max_slots'; end if;
  price := (cfg ->> 'slotGems')::bigint;
  price := price - price * public.store_discount_pct(me) / 100;
  perform public.gem_move(me, -price, 'outfits', 'An outfit slot', null);
  insert into look_slots (user_id, extra) values (me, 1) on conflict (user_id) do update set extra = look_slots.extra + 1;
  return public.look_slot_count(me);
end $$;
grant execute on function public.buy_look_slot() to authenticated;

-- ---------------------------------------------------------------- café races (GH-13)

create table if not exists public.cafe_races (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  ends_at timestamptz not null
);
create table if not exists public.cafe_race_entries (
  race_id bigint not null references public.cafe_races (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  start_orders int not null,
  finished_at timestamptz,
  place int,
  claimed boolean not null default false,
  joined_at timestamptz not null default now(),
  primary key (race_id, user_id)
);
create index if not exists cafe_race_entries_user on public.cafe_race_entries (user_id, joined_at desc);
alter table public.cafe_races enable row level security;
alter table public.cafe_race_entries enable row level security;
drop policy if exists "races are public" on public.cafe_races;
create policy "races are public" on public.cafe_races for select using (true);
drop policy if exists "race entries are public" on public.cafe_race_entries;
create policy "race entries are public" on public.cafe_race_entries for select using (true);

/** My current café race (or the last one, while its prize is waiting). */
create or replace function public.my_cafe_race() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'cafeRace'; e cafe_race_entries; r cafe_races; target int := (cfg ->> 'target')::int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select x.* into e from cafe_race_entries x join cafe_races y on y.id = x.race_id
   where x.user_id = me and (y.ends_at > now() or (x.place is not null and not x.claimed)) order by x.joined_at desc limit 1;
  if e.race_id is null then return null; end if;
  select * into r from cafe_races where id = e.race_id;
  -- Whoever reached the target gets their place (first come, first placed).
  update cafe_race_entries x set finished_at = now(),
         place = 1 + (select count(*) from cafe_race_entries z where z.race_id = x.race_id and z.place is not null)
   where x.race_id = r.id and x.place is null and r.ends_at > now()
     and (select orders_done from cafe_state c where c.user_id = x.user_id) - x.start_orders >= target;
  return jsonb_build_object('id', r.id, 'endsAt', r.ends_at, 'target', target, 'prizes', cfg -> 'prizes',
    'racers', (select jsonb_agg(jsonb_build_object('username', p.username, 'me', p.id = me, 'place', x.place,
                 'orders', least(target, coalesce((select orders_done from cafe_state c where c.user_id = x.user_id), 0) - x.start_orders)) order by x.place nulls last, x.joined_at)
                 from cafe_race_entries x join profiles p on p.id = x.user_id where x.race_id = r.id),
    'mine', (select jsonb_build_object('place', place, 'claimed', claimed) from cafe_race_entries where race_id = r.id and user_id = me));
end $$;
grant execute on function public.my_cafe_race() to authenticated;

/** Join a café race: you go into a race still filling up (or a new one). */
create or replace function public.join_cafe_race() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'cafeRace'; rid bigint; cur jsonb := public.my_cafe_race();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if cur is not null and (cur ->> 'endsAt')::timestamptz > now() then return cur; end if;
  perform pg_advisory_xact_lock(hashtext('cafe-race'));
  select r.id into rid from cafe_races r
   where r.ends_at > now() and r.created_at > now() - make_interval(mins => (cfg ->> 'fillMinutes')::int)
     and (select count(*) from cafe_race_entries x where x.race_id = r.id) < (cfg ->> 'size')::int
   order by r.id limit 1;
  if rid is null then insert into cafe_races (ends_at) values (now() + make_interval(hours => (cfg ->> 'hours')::int)) returning id into rid; end if;
  insert into cafe_race_entries (race_id, user_id, start_orders) values (rid, me, (public.cafe_row(me)).orders_done);
  return public.my_cafe_race();
end $$;
grant execute on function public.join_cafe_race() to authenticated;

create or replace function public.claim_cafe_race() returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); e cafe_race_entries; gems int;
begin
  perform public.my_cafe_race();
  select * into e from cafe_race_entries where user_id = me and place is not null and not claimed order by joined_at desc limit 1 for update;
  if e.race_id is null then raise exception 'no_prize'; end if;
  gems := ((engagement() -> 'cafeRace' -> 'prizes') ->> (e.place - 1))::int;
  update cafe_race_entries set claimed = true where race_id = e.race_id and user_id = me;
  if gems is null then raise exception 'no_prize'; end if;
  perform public.gem_move(me, gems, 'cafe_race', 'Café race: #' || e.place, 'race:' || e.race_id);
  return gems;
end $$;
grant execute on function public.claim_cafe_race() to authenticated;

-- ---------------------------------------------------------------- the café event track (GH-11)

create table if not exists public.cafe_event_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event text not null,
  milestone int not null,
  primary key (user_id, event, milestone)
);
alter table public.cafe_event_claims enable row level security;
drop policy if exists "see own event claims" on public.cafe_event_claims;
create policy "see own event claims" on public.cafe_event_claims for select using (user_id = auth.uid());

create or replace function public.cafe_event_orders(p_user uuid, e jsonb) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from season_xp_events where user_id = p_user and source like 'cafe:%'
     and created_at >= (e ->> 'starts')::timestamptz and created_at < (e ->> 'ends')::timestamptz
$$;
revoke all on function public.cafe_event_orders(uuid, jsonb) from public, anon, authenticated;

create or replace function public.my_cafe_event() returns jsonb
language sql stable security definer set search_path = public as $$
  select (select e || jsonb_build_object('orders', public.cafe_event_orders(auth.uid(), e),
            'claimed', coalesce((select jsonb_agg(milestone) from cafe_event_claims c where c.user_id = auth.uid() and c.event = e ->> 'id'), '[]'::jsonb))
            from jsonb_array_elements(engagement() -> 'cafeEvents') e
           where now() >= (e ->> 'starts')::timestamptz and now() < (e ->> 'ends')::timestamptz + interval '1 day'
           order by e ->> 'starts' limit 1)
$$;
grant execute on function public.my_cafe_event() to authenticated;

create or replace function public.claim_cafe_event(p_event text, p_milestone int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); e jsonb; m jsonb;
begin
  select x into e from jsonb_array_elements(engagement() -> 'cafeEvents') x where x ->> 'id' = p_event;
  if e is null then raise exception 'unknown_event'; end if;
  if now() >= (e ->> 'ends')::timestamptz + interval '1 day' then raise exception 'not_running'; end if;
  m := (e -> 'milestones') -> p_milestone;
  if m is null then raise exception 'invalid'; end if;
  if public.cafe_event_orders(me, e) < (m ->> 'orders')::int then raise exception 'not_done'; end if;
  insert into cafe_event_claims (user_id, event, milestone) values (me, p_event, p_milestone) on conflict do nothing;
  if not found then raise exception 'already_claimed'; end if;
  if m ? 'gems' then perform public.gem_move(me, (m ->> 'gems')::bigint, 'cafe_event', e ->> 'name', 'cev:' || p_event || ':' || p_milestone); end if;
  if m ? 'item' then perform public.grant_cosmetic(me, m ->> 'item', 'cafe_event:' || p_event); end if;
  return m;
end $$;
grant execute on function public.claim_cafe_event(text, int) to authenticated;

-- ---------------------------------------------------------------- the season recap (F-14)

create or replace function public.season_recap(p_season text) returns jsonb
language sql stable security definer set search_path = public as $$
  with w as (select public.season_window(p_season) r)
  select jsonb_build_object('season', p_season, 'xp', public.season_xp(auth.uid(), p_season),
    'rewards', (select count(*) from season_claims where user_id = auth.uid() and season_id = p_season),
    'premium', exists (select 1 from season_passes where user_id = auth.uid() and season_id = p_season) or public.is_plus(auth.uid()),
    'logins', (select count(*) from login_days l, w where l.user_id = auth.uid() and w.r @> l.created_at),
    'quests', (select count(*) from weekly_quest_claims q, w where q.user_id = auth.uid() and w.r @> q.created_at),
    'cafe', (select count(*) from season_xp_events e, w where e.user_id = auth.uid() and e.source like 'cafe:%' and w.r @> e.created_at),
    'parties', (select count(*) from invites i, w where i.host_id = auth.uid() and not coalesce(i.cancelled, false) and w.r @> i.created_at),
    'flights', (select count(*) from flights f, w where f.user_id = auth.uid() and f.status = 'landed' and w.r @> f.landed_at),
    'games', (select count(*) from game_results g, w where g.user_id = auth.uid() and w.r @> g.created_at),
    'crashes', (select count(*) from crashes c, w where c.attacker = auth.uid() and not c.shielded and w.r @> c.created_at),
    'gifts', (select count(*) from store_gifts g, w where g.from_id = auth.uid() and w.r @> g.created_at),
    'stickers', (select count(*) from sticker_owned where user_id = auth.uid() and n > 0),
    'friends', (select count(*) from friendships f, w where auth.uid() in (f.user_id, f.friend_id) and f.status = 'accepted' and w.r @> f.created_at))
$$;
grant execute on function public.season_recap(text) to authenticated;

-- ---------------------------------------------------------------- push cap (N-2)

create table if not exists public.push_log (
  id bigint generated always as identity primary key,
  to_id uuid not null,
  tag text,
  created_at timestamptz not null default now()
);
create index if not exists push_log_to on public.push_log (to_id, created_at desc);
alter table public.push_log enable row level security;

/** May the signed-in player send this engagement push? At most engagementPerDay per recipient (Dubai day). Logs it if so. */
create or replace function public.push_ok(p_to uuid, p_tag text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  if (select count(*) from push_log where to_id = p_to and created_at >= (date_trunc('day', now() at time zone 'Asia/Dubai') at time zone 'Asia/Dubai'))
     >= coalesce((engagement() -> 'push' ->> 'engagementPerDay')::int, 3) then return false; end if;
  insert into push_log (to_id, tag) values (p_to, left(p_tag, 80));
  return true;
end $$;
grant execute on function public.push_ok(uuid, text) to authenticated;

-- ---------------------------------------------------------------- purchase locks after a chargeback (S-10)

create table if not exists public.purchase_locks (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  reason text,
  locked_by uuid,
  created_at timestamptz not null default now()
);
alter table public.purchase_locks enable row level security;

create or replace function public.enforce_spend_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare i jsonb;
begin
  if new.purpose in ('venue_subscription', 'ad_campaign') then return new; end if;
  if exists (select 1 from purchase_locks where user_id = new.user_id) then raise exception 'purchases_locked'; end if;
  i := public.spend_info(new.user_id);
  if (i ->> 'spent')::numeric + (i ->> 'pending')::numeric + new.amount_aed > (i ->> 'cap')::numeric then raise exception 'spend_limit'; end if;
  return new;
end $$;

create or replace function public.admin_lock_purchases(p_username text, p_lock boolean, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid;
begin
  perform require_admin(array['finance']);
  select id into u from profiles where lower(username) = lower(trim(p_username));
  if u is null then raise exception 'unknown_player'; end if;
  if p_lock then insert into purchase_locks (user_id, reason, locked_by) values (u, p_reason, auth.uid()) on conflict (user_id) do update set reason = excluded.reason;
  else delete from purchase_locks where user_id = u; end if;
  perform log_audit(case when p_lock then 'purchases.lock' else 'purchases.unlock' end, u::text, jsonb_build_object('reason', p_reason));
end $$;
grant execute on function public.admin_lock_purchases(text, boolean, text) to authenticated;

create or replace function public.admin_purchase_locks() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin(array['finance']);
  return coalesce((select jsonb_agg(jsonb_build_object('username', p.username, 'reason', l.reason, 'at', l.created_at) order by l.created_at desc)
                     from purchase_locks l join profiles p on p.id = l.user_id), '[]'::jsonb);
end $$;
grant execute on function public.admin_purchase_locks() to authenticated;

-- ---------------------------------------------------------------- private parties (R-7)

alter table public.invites add column if not exists private boolean not null default false;

/** The host makes a party private for Gems: it isn't shown on Gram's live list (guests with the link still come). */
create or replace function public.make_party_private(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); i invites;
begin
  select * into i from invites where code = p_code for update;
  if i.id is null or i.host_id <> me then raise exception 'not_host'; end if;
  if i.private then return; end if;
  perform public.gem_move(me, -(engagement() -> 'privateParty' ->> 'gems')::bigint, 'private_party', 'Private party', null);
  update invites set private = true where id = i.id;
end $$;
grant execute on function public.make_party_private(text) to authenticated;

create or replace function public.live_parties() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x ->> 'arrived' desc), '[]'::jsonb) from (
    select jsonb_build_object('inviteId', i.id, 'title', coalesce(i.title, i.label), 'partyKind', i.kind, 'route', i.route,
             'host', h.username, 'hostId', h.id, 'look', h.citizen -> 'look',
             'arrived', (select count(*) from invite_guests g where g.invite_id = i.id and g.arrived_at is not null)) as x
      from invites i join profiles h on h.id = i.host_id
     where i.kind in ('house_party', 'pool_party', 'club_night', 'seminar') and not coalesce(i.cancelled, false) and not i.private
       and i.starts_at <= now() and coalesce(i.ends_at, i.starts_at + interval '3 hours') > now()
     limit 20) s
$$;
revoke all on function public.live_parties() from public, anon;
grant execute on function public.live_parties() to authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement & monetisation config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (generated by scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); bought AED never counts on Richest (G-5).","gemPacks":[{"id":"handful","name":"Handful of Gems","gems":100,"bonus":0,"priceAed":4.99},{"id":"pouch","name":"Pouch of Gems","gems":400,"bonus":20,"priceAed":18.99},{"id":"bag","name":"Bag of Gems","gems":800,"bonus":80,"priceAed":36.99,"tag":"Popular"},{"id":"chest","name":"Chest of Gems","gems":1600,"bonus":250,"priceAed":74.99},{"id":"vault","name":"Vault of Gems","gems":4000,"bonus":800,"priceAed":184.99,"tag":"Best value"}],"firstPurchaseDouble":true,"starter":{"name":"Starter Pack","priceAed":4.99,"gems":300,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":1200,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":1500,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":100,"aed":50000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":1400,"availability":"rotation","look":{"color":"#d4af37"}},"emote:shop:applause":{"name":"Applause","rarity":"common","gems":80,"availability":"always","look":{"clip":"clap","fx":"👏"},"aed":30000},"emote:shop:salute":{"name":"Salute","rarity":"common","gems":80,"availability":"always","look":{"clip":"wave","fx":"🫡"},"aed":30000},"emote:shop:hearts":{"name":"Hearts","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"💖"}},"emote:shop:dabke":{"name":"Dabke","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"dance","fx":"🪘"}},"emote:shop:toast":{"name":"Mocktail toast","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"🥤"}},"emote:shop:khaleeji":{"name":"Khaleeji hair dance","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"dance","fx":"💃"}},"emote:shop:fireworks":{"name":"Fireworks","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"clap","fx":"🎆"}},"emote:shop:moneyrain":{"name":"Make it rain","rarity":"legendary","gems":1200,"availability":"rotation","look":{"clip":"clap","fx":"💸"}},"title:s2:bargain":{"name":"Bargain Hunter","rarity":"common","gems":0,"availability":"season","season":"s2"},"title:s2:shopper":{"name":"Festival Shopper","rarity":"rare","gems":0,"availability":"season","season":"s2"},"title:s2:royalty":{"name":"Mall Royalty","rarity":"epic","gems":0,"availability":"season","season":"s2"},"title:s2:legend":{"name":"Festival Legend","rarity":"legendary","gems":0,"availability":"season","season":"s2"},"tag:s2:lights":{"name":"Festival Lights tag","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#f472b6,#facc15)","fg":"#3b0764"}},"tag:s2:shopper":{"name":"Big Shopper tag","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#7c3aed,#db2777)","fg":"#ffffff"}},"tag:s2:gold":{"name":"Festival Gold tag","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#fef08a,#f59e0b,#be185d)","fg":"#3b0764","shine":true}},"frame:s2:confetti":{"name":"Confetti frame","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"color":"#ec4899"}},"frame:s2:lantern":{"name":"Lantern frame","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#f59e0b"}},"frame:s2:fireworks":{"name":"Festival Fireworks frame","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"color":"#a855f7","shine":true}},"emote:s2:bags":{"name":"Shopping spree","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🛍️"}},"emote:s2:confetti":{"name":"Confetti pop","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"clip":"clap","fx":"🎊"}},"emote:s2:spin":{"name":"Fireworks spin","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🎇"}},"paint:s2:magenta":{"name":"Festival Magenta paint","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#c026d3"}},"frame:album:a1":{"name":"Album Master frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#22d3ee","shine":true}},"badge:live:nd-2026":{"name":"National Day 2026 badge","rarity":"epic","gems":0,"availability":"reward"},"badge:live:ny-2027":{"name":"New Year 2027 badge","rarity":"epic","gems":0,"availability":"reward"},"frame:ltd:falcon":{"name":"Golden Falcon frame","rarity":"legendary","gems":2000,"availability":"limited","supply":100,"look":{"color":"#eab308","shine":true}},"tag:ltd:founder":{"name":"Founders tag","rarity":"legendary","gems":1500,"availability":"limited","supply":250,"look":{"bg":"linear-gradient(90deg,#0f172a,#334155,#eab308)","fg":"#fde68a","shine":true}},"paint:ltd:goldchrome":{"name":"Gold Chrome paint","rarity":"legendary","gems":3000,"availability":"limited","supply":50,"look":{"color":"#e6be8a"}},"emote:ltd:yacht":{"name":"Yacht wave","rarity":"legendary","gems":1800,"availability":"limited","supply":150,"look":{"clip":"wave","fx":"🛥️"}},"badge:ref:1":{"name":"First Invite badge","rarity":"rare","gems":0,"availability":"reward"},"frame:ref:3":{"name":"Connector frame","rarity":"epic","gems":0,"availability":"reward","look":{"color":"#25d366"}},"title:ref:10":{"name":"City Connector","rarity":"epic","gems":0,"availability":"reward"},"tag:ref:25":{"name":"Dubai Ambassador tag","rarity":"legendary","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#065f46,#25d366,#facc15)","fg":"#ffffff","shine":true}},"title:build:dubai":{"name":"Builder of Dubai","rarity":"epic","gems":0,"availability":"reward"},"title:build:abu-dhabi":{"name":"Builder of Abu Dhabi","rarity":"epic","gems":0,"availability":"reward"},"title:build:doha":{"name":"Builder of Doha","rarity":"epic","gems":0,"availability":"reward"}},"dailyLogin":{"cycle":[{"gems":5,"xp":15},{"aed":5000,"xp":15},{"gems":10,"xp":15},{"aed":10000,"xp":15},{"gems":15,"xp":15},{"aed":20000,"xp":15},{"gems":40,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"gems":100,"item":"tag:shop:streak-30"},"60":{"gems":200,"item":"title:shop:devoted"},"100":{"gems":500,"item":"frame:shop:century"}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":15,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":20,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":15,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":20,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":10,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":15,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":10,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":15,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":10,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":15,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":20,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":10,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":20,"xp":60}]},"seasonPass":{"s2":{"tiers":100,"xpPerTier":60,"passGems":950,"skipGems":150,"maxSkips":25,"free":[{"tier":3,"gems":5},{"tier":6,"aed":20000},{"tier":9,"gems":5},{"tier":12,"aed":20000},{"tier":15,"item":"title:s2:bargain"},{"tier":18,"gems":5},{"tier":21,"aed":20000},{"tier":24,"gems":5},{"tier":27,"aed":20000},{"tier":30,"item":"tag:s2:lights"},{"tier":33,"gems":5},{"tier":36,"aed":20000},{"tier":39,"gems":5},{"tier":42,"aed":20000},{"tier":45,"item":"frame:s2:confetti"},{"tier":48,"gems":5},{"tier":51,"aed":20000},{"tier":54,"gems":5},{"tier":57,"aed":20000},{"tier":60,"item":"emote:s2:bags"},{"tier":63,"gems":5},{"tier":66,"aed":20000},{"tier":69,"gems":5},{"tier":72,"aed":20000},{"tier":75,"item":"title:s2:shopper"},{"tier":78,"gems":5},{"tier":81,"aed":20000},{"tier":84,"gems":5},{"tier":87,"aed":20000},{"tier":90,"item":"emote:shop:applause"},{"tier":93,"gems":5},{"tier":96,"aed":20000},{"tier":99,"gems":5}],"premium":[{"tier":1,"aed":25000},{"tier":2,"aed":25000},{"tier":3,"gems":20},{"tier":4,"aed":25000},{"tier":5,"gems":50},{"tier":6,"gems":20},{"tier":7,"aed":25000},{"tier":8,"aed":25000},{"tier":9,"gems":20},{"tier":10,"item":"frame:s2:lantern"},{"tier":11,"aed":25000},{"tier":12,"gems":20},{"tier":13,"aed":25000},{"tier":14,"aed":25000},{"tier":15,"gems":50},{"tier":16,"aed":25000},{"tier":17,"aed":25000},{"tier":18,"gems":20},{"tier":19,"aed":25000},{"tier":20,"item":"title:s2:royalty"},{"tier":21,"gems":20},{"tier":22,"aed":25000},{"tier":23,"aed":25000},{"tier":24,"gems":20},{"tier":25,"gems":50},{"tier":26,"aed":25000},{"tier":27,"gems":20},{"tier":28,"aed":25000},{"tier":29,"aed":25000},{"tier":30,"item":"emote:s2:confetti"},{"tier":31,"aed":25000},{"tier":32,"aed":25000},{"tier":33,"gems":20},{"tier":34,"aed":25000},{"tier":35,"gems":50},{"tier":36,"gems":20},{"tier":37,"aed":25000},{"tier":38,"aed":25000},{"tier":39,"gems":20},{"tier":40,"item":"tag:s2:shopper"},{"tier":41,"aed":25000},{"tier":42,"gems":20},{"tier":43,"aed":25000},{"tier":44,"aed":25000},{"tier":45,"gems":50},{"tier":46,"aed":25000},{"tier":47,"aed":25000},{"tier":48,"gems":20},{"tier":49,"aed":25000},{"tier":50,"item":"paint:s2:magenta"},{"tier":51,"gems":20},{"tier":52,"aed":25000},{"tier":53,"aed":25000},{"tier":54,"gems":20},{"tier":55,"gems":50},{"tier":56,"aed":25000},{"tier":57,"gems":20},{"tier":58,"aed":25000},{"tier":59,"aed":25000},{"tier":60,"item":"emote:s2:spin"},{"tier":61,"aed":25000},{"tier":62,"aed":25000},{"tier":63,"gems":20},{"tier":64,"aed":25000},{"tier":65,"gems":50},{"tier":66,"gems":20},{"tier":67,"aed":25000},{"tier":68,"aed":25000},{"tier":69,"gems":20},{"tier":70,"item":"title:s2:legend"},{"tier":71,"aed":25000},{"tier":72,"gems":20},{"tier":73,"aed":25000},{"tier":74,"aed":25000},{"tier":75,"gems":50},{"tier":76,"aed":25000},{"tier":77,"aed":25000},{"tier":78,"gems":20},{"tier":79,"aed":25000},{"tier":80,"item":"tag:s2:gold"},{"tier":81,"gems":20},{"tier":82,"aed":25000},{"tier":83,"aed":25000},{"tier":84,"gems":20},{"tier":85,"gems":50},{"tier":86,"aed":25000},{"tier":87,"gems":20},{"tier":88,"aed":25000},{"tier":89,"aed":25000},{"tier":90,"item":"emote:shop:khaleeji"},{"tier":91,"aed":25000},{"tier":92,"aed":25000},{"tier":93,"gems":20},{"tier":94,"aed":25000},{"tier":95,"gems":50},{"tier":96,"gems":20},{"tier":97,"aed":25000},{"tier":98,"aed":25000},{"tier":99,"gems":20},{"tier":100,"item":"frame:s2:fireworks"}]}},"gifting":{"friendsOnly":true,"noteMax":80},"energy":{"cap":50,"overfillCap":200,"regenMinutes":6,"start":50},"album":{"id":"a1","name":"Dubai Life Album · Season 2","starts":"2026-11-30T00:00:00Z","ends":"2027-02-08T05:00:00Z","packSize":4,"starWeights":{"1":60,"2":25,"3":10,"4":4,"5":1},"goldTradeWindows":[["2026-12-19T05:00:00Z","2026-12-21T19:00:00Z"],["2027-01-23T05:00:00Z","2027-01-25T19:00:00Z"]],"sendsPerDay":10,"packsFrom":{"login":1,"weeklyQuest":1,"cafeOrdersEvery":3,"firstHelpOfDay":1},"setReward":{"gems":15,"aed":20000},"albumReward":{"gems":200,"item":"frame:album:a1"},"sets":[{"id":"landmarks","name":"Landmarks","icon":"🏙️","stickers":[{"id":"landmarks-1","name":"Dubai Fountain","stars":1},{"id":"landmarks-2","name":"Jumeirah Mosque","stars":1},{"id":"landmarks-3","name":"Al Fahidi wind towers","stars":1},{"id":"landmarks-4","name":"Dubai Frame","stars":1},{"id":"landmarks-5","name":"Ain Dubai","stars":2},{"id":"landmarks-6","name":"Atlantis The Palm","stars":2},{"id":"landmarks-7","name":"Museum of the Future","stars":3},{"id":"landmarks-8","name":"Burj Al Arab","stars":4},{"id":"landmarks-9","name":"Burj Khalifa","stars":5}]},{"id":"cars","name":"Cars","icon":"🏎️","stickers":[{"id":"cars-1","name":"Classic 4x4","stars":1},{"id":"cars-2","name":"Convertible","stars":1},{"id":"cars-3","name":"Dune buggy","stars":1},{"id":"cars-4","name":"Luxury SUV","stars":1},{"id":"cars-5","name":"Limousine","stars":2},{"id":"cars-6","name":"Rally car","stars":2},{"id":"cars-7","name":"Electric hypercar","stars":3},{"id":"cars-8","name":"Police supercar","stars":4},{"id":"cars-9","name":"Gold sports car","stars":5}]},{"id":"travel","name":"Travel","icon":"✈️","stickers":[{"id":"travel-1","name":"Boarding pass","stars":1},{"id":"travel-2","name":"Passport stamp","stars":1},{"id":"travel-3","name":"Window seat","stars":1},{"id":"travel-4","name":"Baggage belt","stars":1},{"id":"travel-5","name":"Duty free bag","stars":2},{"id":"travel-6","name":"Control tower","stars":2},{"id":"travel-7","name":"Airport lounge","stars":3},{"id":"travel-8","name":"Jumbo jet","stars":4},{"id":"travel-9","name":"First class suite","stars":5}]},{"id":"souks","name":"Souks","icon":"🧺","stickers":[{"id":"souks-1","name":"Spice Souk","stars":1},{"id":"souks-2","name":"Textile Souk","stars":1},{"id":"souks-3","name":"Lanterns","stars":1},{"id":"souks-4","name":"Saffron","stars":1},{"id":"souks-5","name":"Abra ride","stars":2},{"id":"souks-6","name":"Perfume Souk","stars":2},{"id":"souks-7","name":"Carpet seller","stars":3},{"id":"souks-8","name":"Dhow","stars":4},{"id":"souks-9","name":"Gold Souk","stars":5}]},{"id":"desert","name":"Desert","icon":"🐪","stickers":[{"id":"desert-1","name":"Dunes","stars":1},{"id":"desert-2","name":"Henna","stars":1},{"id":"desert-3","name":"Sandboarding","stars":1},{"id":"desert-4","name":"Desert camp","stars":1},{"id":"desert-5","name":"Camel","stars":2},{"id":"desert-6","name":"Desert rose","stars":2},{"id":"desert-7","name":"Oryx","stars":3},{"id":"desert-8","name":"Stargazing","stars":4},{"id":"desert-9","name":"Falcon","stars":5}]},{"id":"nights","name":"Night life","icon":"🪩","stickers":[{"id":"nights-1","name":"Neon sign","stars":1},{"id":"nights-2","name":"Mocktail","stars":1},{"id":"nights-3","name":"Late-night shawarma","stars":1},{"id":"nights-4","name":"Karaoke","stars":1},{"id":"nights-5","name":"Dance floor","stars":2},{"id":"nights-6","name":"DJ booth","stars":2},{"id":"nights-7","name":"Laser show","stars":3},{"id":"nights-8","name":"VIP table","stars":4},{"id":"nights-9","name":"Rooftop lounge","stars":5}]},{"id":"food","name":"Food","icon":"🍢","stickers":[{"id":"food-1","name":"Karak","stars":1},{"id":"food-2","name":"Dates","stars":1},{"id":"food-3","name":"Manakish","stars":1},{"id":"food-4","name":"Shawarma","stars":1},{"id":"food-5","name":"Luqaimat","stars":2},{"id":"food-6","name":"Biryani","stars":2},{"id":"food-7","name":"Machboos","stars":3},{"id":"food-8","name":"Kunafa","stars":4},{"id":"food-9","name":"Camel milk ice cream","stars":5}]},{"id":"family","name":"Families","icon":"👨‍👩‍👧","stickers":[{"id":"family-1","name":"School run","stars":1},{"id":"family-2","name":"Family picnic","stars":1},{"id":"family-3","name":"Family car","stars":1},{"id":"family-4","name":"Birthday cake","stars":1},{"id":"family-5","name":"Eid gifts","stars":2},{"id":"family-6","name":"Grandma's majlis","stars":2},{"id":"family-7","name":"New baby","stars":3},{"id":"family-8","name":"Twins","stars":4},{"id":"family-9","name":"Wedding","stars":5}]},{"id":"beach","name":"Beach","icon":"🏖️","stickers":[{"id":"beach-1","name":"Seashell","stars":1},{"id":"beach-2","name":"Sandcastle","stars":1},{"id":"beach-3","name":"Paddle board","stars":1},{"id":"beach-4","name":"Lifeguard tower","stars":1},{"id":"beach-5","name":"Kite Beach","stars":2},{"id":"beach-6","name":"Jet ski","stars":2},{"id":"beach-7","name":"Beach club","stars":3},{"id":"beach-8","name":"JBR beach","stars":4},{"id":"beach-9","name":"Sunset","stars":5}]},{"id":"festival","name":"Shopping Festival","icon":"🛍️","stickers":[{"id":"festival-1","name":"Shopping bags","stars":1},{"id":"festival-2","name":"Sale sign","stars":1},{"id":"festival-3","name":"Gift wrap","stars":1},{"id":"festival-4","name":"Sneakers","stars":1},{"id":"festival-5","name":"Perfume","stars":2},{"id":"festival-6","name":"Mall fountain","stars":2},{"id":"festival-7","name":"Festival lights","stars":3},{"id":"festival-8","name":"Designer bag","stars":4},{"id":"festival-9","name":"Gold necklace","stars":5}]},{"id":"sports","name":"Sports","icon":"⚽","stickers":[{"id":"sports-1","name":"Gym","stars":1},{"id":"sports-2","name":"Padel","stars":1},{"id":"sports-3","name":"Football","stars":1},{"id":"sports-4","name":"Cricket","stars":1},{"id":"sports-5","name":"Golf","stars":2},{"id":"sports-6","name":"Marathon","stars":2},{"id":"sports-7","name":"Boxing","stars":3},{"id":"sports-8","name":"Horse racing","stars":4},{"id":"sports-9","name":"Camel racing","stars":5}]},{"id":"abudhabi","name":"Abu Dhabi","icon":"🕌","stickers":[{"id":"abudhabi-1","name":"Corniche","stars":1},{"id":"abudhabi-2","name":"Mangroves","stars":1},{"id":"abudhabi-3","name":"Saadiyat beach","stars":1},{"id":"abudhabi-4","name":"Theme park","stars":1},{"id":"abudhabi-5","name":"Falcon hospital","stars":2},{"id":"abudhabi-6","name":"Yas track","stars":2},{"id":"abudhabi-7","name":"Qasr Al Watan","stars":3},{"id":"abudhabi-8","name":"Louvre dome","stars":4},{"id":"abudhabi-9","name":"Grand Mosque","stars":5}]},{"id":"doha","name":"Doha","icon":"🇶🇦","stickers":[{"id":"doha-1","name":"Corniche walk","stars":1},{"id":"doha-2","name":"Dhow harbour","stars":1},{"id":"doha-3","name":"Katara","stars":1},{"id":"doha-4","name":"Stadium","stars":1},{"id":"doha-5","name":"Desert sea","stars":2},{"id":"doha-6","name":"The Pearl","stars":2},{"id":"doha-7","name":"Doha skyline","stars":3},{"id":"doha-8","name":"Souq Waqif","stars":4},{"id":"doha-9","name":"Museum of Islamic Art","stars":5}]},{"id":"homes","name":"Homes","icon":"🏡","stickers":[{"id":"homes-1","name":"House keys","stars":1},{"id":"homes-2","name":"Studio flat","stars":1},{"id":"homes-3","name":"Balcony view","stars":1},{"id":"homes-4","name":"Majlis","stars":1},{"id":"homes-5","name":"Smart home","stars":2},{"id":"homes-6","name":"Pool","stars":2},{"id":"homes-7","name":"Villa","stars":3},{"id":"homes-8","name":"Penthouse","stars":4},{"id":"homes-9","name":"Mansion","stars":5}]},{"id":"careers","name":"Careers","icon":"💼","stickers":[{"id":"careers-1","name":"Barista","stars":1},{"id":"careers-2","name":"Office tower","stars":1},{"id":"careers-3","name":"Chef","stars":1},{"id":"careers-4","name":"Real estate agent","stars":1},{"id":"careers-5","name":"Doctor","stars":2},{"id":"careers-6","name":"Lawyer","stars":2},{"id":"careers-7","name":"Tech startup","stars":3},{"id":"careers-8","name":"Pilot","stars":4},{"id":"careers-9","name":"Influencer","stars":5}]},{"id":"learning","name":"Learning","icon":"🎓","stickers":[{"id":"learning-1","name":"Book","stars":1},{"id":"learning-2","name":"Library","stars":1},{"id":"learning-3","name":"Arabic lesson","stars":1},{"id":"learning-4","name":"Coding class","stars":1},{"id":"learning-5","name":"Science lab","stars":2},{"id":"learning-6","name":"Driving licence","stars":2},{"id":"learning-7","name":"Diploma","stars":3},{"id":"learning-8","name":"Graduation cap","stars":4},{"id":"learning-9","name":"Scholarship","stars":5}]},{"id":"love","name":"Love","icon":"💞","stickers":[{"id":"love-1","name":"Roses","stars":1},{"id":"love-2","name":"Love letter","stars":1},{"id":"love-3","name":"First date","stars":1},{"id":"love-4","name":"Dinner for two","stars":1},{"id":"love-5","name":"Dance","stars":2},{"id":"love-6","name":"Engagement party","stars":2},{"id":"love-7","name":"Proposal ring","stars":3},{"id":"love-8","name":"Honeymoon","stars":4},{"id":"love-9","name":"Anniversary","stars":5}]},{"id":"money","name":"Money","icon":"💰","stickers":[{"id":"money-1","name":"Wallet","stars":1},{"id":"money-2","name":"Bank card","stars":1},{"id":"money-3","name":"Savings jar","stars":1},{"id":"money-4","name":"Payday","stars":1},{"id":"money-5","name":"Piggy bank","stars":2},{"id":"money-6","name":"Stock chart","stars":2},{"id":"money-7","name":"Cash drop","stars":3},{"id":"money-8","name":"Gold bar","stars":4},{"id":"money-9","name":"Diamond","stars":5}]},{"id":"seasons","name":"Seasons","icon":"🌙","stickers":[{"id":"seasons-1","name":"Fog morning","stars":1},{"id":"seasons-2","name":"Rain day","stars":1},{"id":"seasons-3","name":"Winter breeze","stars":1},{"id":"seasons-4","name":"Summer heat","stars":1},{"id":"seasons-5","name":"Diwali lights","stars":2},{"id":"seasons-6","name":"Ramadan lantern","stars":2},{"id":"seasons-7","name":"Eid moon","stars":3},{"id":"seasons-8","name":"National Day flag","stars":4},{"id":"seasons-9","name":"New Year fireworks","stars":5}]},{"id":"legends","name":"Legends","icon":"👑","stickers":[{"id":"legends-1","name":"City star","stars":1},{"id":"legends-2","name":"Party legend","stars":1},{"id":"legends-3","name":"Big giver","stars":1},{"id":"legends-4","name":"Marathon medal","stars":1},{"id":"legends-5","name":"Champion belt","stars":2},{"id":"legends-6","name":"Richest trophy","stars":2},{"id":"legends-7","name":"Top user crown","stars":3},{"id":"legends-8","name":"Golden visa","stars":4},{"id":"legends-9","name":"Dubai Life legend","stars":5}]}]},"help":{"energyPerHelp":5,"helpsPerRequest":3,"requestEveryHours":8,"helperGems":2,"helperDailyCap":5},"crash":{"pctOfCash":2,"maxAed":20000,"perTargetPerDay":1,"receivedPerDay":3,"shieldCap":3,"shieldEveryHours":24,"friendsOnly":true},"cafe":{"board":{"cols":7,"rows":9},"chains":{"drinks":{"name":"Drinks","generator":"Tea kettle","items":["Tea leaves","Cup of tea","Karak","Saffron karak","Karak flask","Karak tray","Tea set","Golden tea service"],"icons":["🌿","🍵","☕","🧡","🫖","🍶","🫖✨","🏆"]},"bakery":{"name":"Bakery","generator":"Oven","items":["Flour","Dough","Khubz","Manakish","Cheese manakish","Zaatar platter","Bakery basket","Festival bread tower"],"icons":["🌾","🥣","🫓","🍕","🧀","🍽️","🧺","🗼"]},"sweets":{"name":"Sweets","generator":"Sweet stand","items":["Dates","Date pair","Luqaimat","Kunafa slice","Kunafa tray","Baklava box","Sweets platter","Royal sweets tower"],"icons":["🌴","🟤","🍩","🍰","🥮","🎁","🍬","👑"]}},"generatorCharges":12,"rechargeMinutes":30,"skipGemsPer10Min":1,"freeSlots":6,"maxSlots":12,"slotGems":30,"orderAedPerTap":800,"orderStarsByLevel":[1,1,1,1,2,2,3,3],"energyCheckPct":80,"piggy":{"gemsPerOrder":2,"cap":300,"priceAed":9.99,"minToBreak":60},"bubble":{"gemsPerLevel":5,"fromLevel":4},"scenes":[1,1,1,1,2,1,1,2,2,3,1,1,2,1,2,2,2,2,3,3],"renovation":[{"id":"floor","name":"Floor","cost":2,"options":["Sandstone tiles","Marble","Patterned mosaic"]},{"id":"counter","name":"Counter","cost":2,"options":["Wooden counter","Brass counter","Turquoise tiles"]},{"id":"lights","name":"Lights","cost":3,"options":["Lanterns","Neon sign","Crystal chandelier"]},{"id":"seating","name":"Seating","cost":3,"options":["Floor cushions","Cafe stools","Velvet sofas"]},{"id":"sign","name":"Sign","cost":3,"options":["Hand-painted sign","Gold letters","Neon script"]},{"id":"plants","name":"Plants","cost":2,"options":["Date palms","Jasmine","Desert succulents"]},{"id":"terrace","name":"Terrace","cost":4,"options":["Creek view deck","Rooftop terrace","Garden courtyard"]}]},"vip":{"monthlyGems":300,"storeDiscountPct":10},"crews":{"maxMembers":30,"nameMax":24,"createAed":100000,"chatMax":300,"badges":["🦅","🐪","🌴","🏙️","💎","🔥","⚡","👑","🌙","⭐","🏎️","🛥️"],"warPrizes":[100,60,40],"build":{"names":["Beach club","Desert camp","Rooftop lounge","Dhow restaurant"],"milestones":[{"energy":100,"gems":10},{"energy":300,"gems":20},{"energy":600,"gems":30},{"energy":1000,"gems":50}]}},"tournaments":[{"id":"t20261205","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-05T05:00:00Z","ends":"2026-12-06T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261212","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2026-12-12T05:00:00Z","ends":"2026-12-13T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261219","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2026-12-19T05:00:00Z","ends":"2026-12-20T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261226","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-26T05:00:00Z","ends":"2026-12-27T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270102","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-02T05:00:00Z","ends":"2027-01-03T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270109","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-09T05:00:00Z","ends":"2027-01-10T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270116","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-01-16T05:00:00Z","ends":"2027-01-17T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270123","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-23T05:00:00Z","ends":"2027-01-24T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270130","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-30T05:00:00Z","ends":"2027-01-31T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270206","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-02-06T05:00:00Z","ends":"2027-02-07T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]}],"boosts":[{"id":"cafe-evening","label":"Double café rewards","kind":"cafe","x":2,"days":[1,3,5],"hourGst":20,"minutes":30}],"liveEvents":[{"id":"nd-2026","name":"National Day air show","fx":"🇦🇪","starts":"2026-12-02T14:00:00Z","ends":"2026-12-02T17:00:00Z","gems":25,"item":"badge:live:nd-2026"},{"id":"ny-2027","name":"New Year fireworks","fx":"🎆","starts":"2026-12-31T19:30:00Z","ends":"2026-12-31T21:30:00Z","gems":50,"item":"badge:live:ny-2027"}],"market":{"feePct":30,"holdHours":24,"minPrice":10,"maxPrice":100000,"tradeable":["always","rotation","limited","ugc"]},"creators":{"sharePct":5},"ugc":{"tagPriceGems":300,"creatorPct":10,"maxPending":3,"nameMax":24},"landmarks":{"stages":[{"aed":20000,"gems":10},{"aed":50000,"gems":15},{"aed":100000,"gems":20},{"aed":200000,"gems":30},{"aed":400000,"gems":50}],"cities":[{"id":"dubai","name":"Dubai","title":"title:build:dubai","landmarks":[{"id":"burj","name":"Burj Khalifa","icon":"🏙️"},{"id":"frame","name":"Dubai Frame","icon":"🖼️"},{"id":"future","name":"Museum of the Future","icon":"🔮"}]},{"id":"abu-dhabi","name":"Abu Dhabi","title":"title:build:abu-dhabi","landmarks":[{"id":"mosque","name":"Grand Mosque","icon":"🕌"},{"id":"louvre","name":"Louvre dome","icon":"🏛️"}]},{"id":"doha","name":"Doha","title":"title:build:doha","landmarks":[{"id":"mia","name":"Museum of Islamic Art","icon":"🏺"},{"id":"souq","name":"Souq Waqif","icon":"🏮"}]}]},"homeLikes":{"perOwnerPerWeek":1},"comeback":{"awayDays":7,"gems":50},"referralLadder":[{"n":1,"gems":20,"item":"badge:ref:1"},{"n":3,"gems":50,"item":"frame:ref:3"},{"n":10,"gems":150,"item":"title:ref:10"},{"n":25,"gems":400,"item":"tag:ref:25"}],"outfits":{"freeSlots":5,"maxSlots":10,"slotGems":40,"nameMax":20},"cafeRace":{"size":5,"target":10,"hours":24,"fillMinutes":60,"prizes":[60,30,15]},"cafeEvents":[{"id":"dsf-kitchen","name":"Shopping Festival kitchen","icon":"🛍️","starts":"2026-12-14T05:00:00Z","ends":"2026-12-24T05:00:00Z","milestones":[{"orders":5,"gems":10},{"orders":15,"gems":25},{"orders":30,"gems":40},{"orders":50,"item":"emote:s2:confetti"}]},{"id":"winter-karak","name":"Winter karak week","icon":"❄️","starts":"2027-01-11T05:00:00Z","ends":"2027-01-18T05:00:00Z","milestones":[{"orders":5,"gems":10},{"orders":15,"gems":25},{"orders":30,"gems":40},{"orders":50,"gems":80}]}],"push":{"engagementPerDay":3,"quietFrom":23,"quietTo":8},"privateParty":{"gems":50}}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
