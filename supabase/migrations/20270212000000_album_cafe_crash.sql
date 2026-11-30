-- Engagement Phase 3: energy (M-2) and shields (M-8), the sticker album with packs earned from play only (M-3, G-2), trading
-- duplicates with friends and gold-sticker weekends (M-4, M-5), help requests (M-6), party crashes (M-7), and the merge-2
-- karak café (GH-1…GH-10): server-made customer orders checked against the energy really spent, stars for the story and the
-- renovation, bubble items, extra board slots, generator skips and the piggy bank (bought with the normal checkout, the
-- amount shown before paying). Config: src/data/engagement/engagement.json → energy, album, help, crash, cafe.

-- ---------------------------------------------------------------- energy and shields

create table if not exists public.energy_state (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  stored int not null,
  at timestamptz not null default now(),
  shields int not null default 3,
  shields_at timestamptz not null default now()
);
alter table public.energy_state enable row level security;
drop policy if exists "see own energy" on public.energy_state;
create policy "see own energy" on public.energy_state for select using (user_id = auth.uid());

create or replace function public.energy_row(p_user uuid) returns energy_state
language plpgsql security definer set search_path = public as $$
declare e energy_state;
begin
  insert into energy_state (user_id, stored) values (p_user, coalesce((engagement() -> 'energy' ->> 'start')::int, 50)) on conflict do nothing;
  select * into e from energy_state where user_id = p_user for update;
  return e;
end $$;
revoke all on function public.energy_row(uuid) from public, anon, authenticated;

/** Energy now: refills one every regenMinutes up to the cap; gifts can overfill past it (and then it doesn't refill). */
create or replace function public.energy_now(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when e.user_id is null then coalesce((engagement() -> 'energy' ->> 'start')::int, 50)
              when e.stored >= (engagement() -> 'energy' ->> 'cap')::int then e.stored
              else least((engagement() -> 'energy' ->> 'cap')::int,
                         e.stored + floor(extract(epoch from now() - e.at) / 60 / (engagement() -> 'energy' ->> 'regenMinutes')::numeric)::int) end
    from (select 1) one left join energy_state e on e.user_id = p_user
$$;
revoke all on function public.energy_now(uuid) from public, anon, authenticated;

/** Add (gifts, help) or take (taps) energy, keeping the refill clock fair. */
create or replace function public.energy_change(p_user uuid, p_delta int) returns int
language plpgsql security definer set search_path = public as $$
declare e energy_state := public.energy_row(p_user); cap int := (engagement() -> 'energy' ->> 'cap')::int;
        regen numeric := (engagement() -> 'energy' ->> 'regenMinutes')::numeric; cur int := public.energy_now(p_user); gained int; nxt int; t timestamptz;
begin
  gained := greatest(0, cur - e.stored);
  t := case when cur >= cap then now() else e.at + make_interval(mins => (gained * regen)::int) end;
  nxt := cur + p_delta;
  if nxt < 0 then raise exception 'not_enough_energy'; end if;
  nxt := least(nxt, (engagement() -> 'energy' ->> 'overfillCap')::int);
  update energy_state set stored = nxt, at = case when cur >= cap and nxt < cap then now() else t end where user_id = p_user;
  return nxt;
end $$;
revoke all on function public.energy_change(uuid, int) from public, anon, authenticated;

create or replace function public.shields_now(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce((select least((engagement() -> 'crash' ->> 'shieldCap')::int,
           shields + floor(extract(epoch from now() - shields_at) / 3600 / (engagement() -> 'crash' ->> 'shieldEveryHours')::numeric)::int)
           from energy_state where user_id = p_user), (engagement() -> 'crash' ->> 'shieldCap')::int)
$$;
revoke all on function public.shields_now(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- the sticker album

create table if not exists public.sticker_owned (
  user_id uuid not null references public.profiles (id) on delete cascade,
  album text not null,
  sticker text not null,
  n int not null default 0 check (n >= 0),
  primary key (user_id, album, sticker)
);
create table if not exists public.sticker_packs (
  user_id uuid not null references public.profiles (id) on delete cascade,
  album text not null,
  pending int not null default 0 check (pending >= 0),
  opened int not null default 0,
  primary key (user_id, album)
);
create table if not exists public.sticker_rewards (
  user_id uuid not null references public.profiles (id) on delete cascade,
  album text not null,
  set_id text not null,                  -- '*' for the whole album
  created_at timestamptz not null default now(),
  primary key (user_id, album, set_id)
);
create table if not exists public.sticker_sends (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.profiles (id) on delete cascade,
  to_id uuid not null references public.profiles (id) on delete cascade,
  album text not null,
  sticker text not null,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists sticker_sends_from on public.sticker_sends (from_id, created_at desc);
create index if not exists sticker_sends_to on public.sticker_sends (to_id, seen);
alter table public.sticker_owned enable row level security;
alter table public.sticker_packs enable row level security;
alter table public.sticker_rewards enable row level security;
alter table public.sticker_sends enable row level security;
-- Who has which stickers is public (so friends can see what to trade).
drop policy if exists "stickers are public" on public.sticker_owned;
create policy "stickers are public" on public.sticker_owned for select using (true);
drop policy if exists "see own packs" on public.sticker_packs;
create policy "see own packs" on public.sticker_packs for select using (user_id = auth.uid());
drop policy if exists "see own sticker rewards" on public.sticker_rewards;
create policy "see own sticker rewards" on public.sticker_rewards for select using (user_id = auth.uid());
drop policy if exists "see own sticker sends" on public.sticker_sends;
create policy "see own sticker sends" on public.sticker_sends for select using (auth.uid() in (from_id, to_id));

create or replace function public.album_cfg() returns jsonb language sql stable set search_path = public as $$ select engagement() -> 'album' $$;
create or replace function public.album_active() returns boolean
language sql stable set search_path = public as $$
  select coalesce(now() >= (album_cfg() ->> 'starts')::timestamptz and now() < (album_cfg() ->> 'ends')::timestamptz, false)
$$;
/** Every sticker in the album: its set and stars. */
create or replace function public.album_stickers() returns table (set_id text, sticker text, stars int)
language sql stable set search_path = public as $$
  select s ->> 'id', k ->> 'id', (k ->> 'stars')::int
    from jsonb_array_elements(album_cfg() -> 'sets') s, jsonb_array_elements(s -> 'stickers') k
$$;
create or replace function public.gold_trade_open() returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from jsonb_array_elements(album_cfg() -> 'goldTradeWindows') w
                  where now() >= (w ->> 0)::timestamptz and now() < (w ->> 1)::timestamptz)
$$;
grant execute on function public.gold_trade_open() to authenticated;

/** Packs come only from play: logins, weekly quests, café orders and helping friends (never bought, G-2). */
create or replace function public.grant_sticker_packs(p_user uuid, p_n int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.album_active() or coalesce(p_n, 0) <= 0 then return; end if;
  insert into sticker_packs (user_id, album, pending) values (p_user, album_cfg() ->> 'id', p_n)
    on conflict (user_id, album) do update set pending = sticker_packs.pending + excluded.pending;
end $$;
revoke all on function public.grant_sticker_packs(uuid, int) from public, anon, authenticated;

/** Pays set rewards (and the album reward) the player has newly completed. Returns the sets completed now. */
create or replace function public.album_check_sets(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a text := album_cfg() ->> 'id'; s record; done jsonb := '[]'::jsonb; r jsonb := album_cfg() -> 'setReward'; ar jsonb := album_cfg() -> 'albumReward';
begin
  for s in select x.set_id from album_stickers() x group by x.set_id
            having count(*) = count(*) filter (where exists (select 1 from sticker_owned o where o.user_id = p_user and o.album = a and o.sticker = x.sticker and o.n > 0)) loop
    insert into sticker_rewards (user_id, album, set_id) values (p_user, a, s.set_id) on conflict do nothing;
    if found then
      perform public.gem_move(p_user, (r ->> 'gems')::bigint, 'album', 'Album set: ' || s.set_id, 'album:' || a || ':' || s.set_id);
      perform coin_move(p_user, (r ->> 'aed')::bigint, 'grant', 'Album set complete', 'album:' || a || ':' || s.set_id);
      done := done || to_jsonb(s.set_id);
    end if;
  end loop;
  if (select count(*) from sticker_rewards where user_id = p_user and album = a and set_id <> '*') = (select count(distinct set_id) from album_stickers()) then
    insert into sticker_rewards (user_id, album, set_id) values (p_user, a, '*') on conflict do nothing;
    if found then
      perform public.gem_move(p_user, (ar ->> 'gems')::bigint, 'album', 'Album complete', 'album:' || a || ':*');
      perform public.grant_cosmetic(p_user, ar ->> 'item', 'album:' || a);
      done := done || '"*"'::jsonb;
    end if;
  end if;
  return done;
end $$;
revoke all on function public.album_check_sets(uuid) from public, anon, authenticated;

/** Open one earned pack: packSize stickers, stars drawn by weight (earned packs only, never paid for). */
create or replace function public.open_sticker_pack() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a text := album_cfg() ->> 'id'; w jsonb := album_cfg() -> 'starWeights'; total int; roll numeric; st int; pick text;
        got jsonb := '[]'::jsonb; had int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not public.album_active() then raise exception 'album_closed'; end if;
  update sticker_packs set pending = pending - 1, opened = opened + 1 where user_id = me and album = a and pending > 0;
  if not found then raise exception 'no_packs'; end if;
  select sum(value::int) into total from jsonb_each_text(w);
  for i in 1 .. coalesce((album_cfg() ->> 'packSize')::int, 4) loop
    roll := random() * total;
    select k::int into st from (select key k, sum(value::int) over (order by key::int) c from jsonb_each_text(w)) t where c > roll order by k::int limit 1;
    select x.sticker into pick from album_stickers() x where x.stars = st order by random() limit 1;
    select n into had from sticker_owned where user_id = me and album = a and sticker = pick;
    insert into sticker_owned (user_id, album, sticker, n) values (me, a, pick, 1)
      on conflict (user_id, album, sticker) do update set n = sticker_owned.n + 1;
    got := got || jsonb_build_object('id', pick, 'stars', st, 'new', coalesce(had, 0) = 0);
  end loop;
  return jsonb_build_object('stickers', got, 'sets', public.album_check_sets(me));
end $$;
grant execute on function public.open_sticker_pack() to authenticated;

create or replace function public.my_album() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'album', album_cfg() ->> 'id', 'active', public.album_active(), 'goldOpen', public.gold_trade_open(),
    'owned', coalesce((select jsonb_object_agg(sticker, n) from sticker_owned where user_id = auth.uid() and album = album_cfg() ->> 'id' and n > 0), '{}'::jsonb),
    'packs', coalesce((select pending from sticker_packs where user_id = auth.uid() and album = album_cfg() ->> 'id'), 0),
    'sets', coalesce((select jsonb_agg(set_id) from sticker_rewards where user_id = auth.uid() and album = album_cfg() ->> 'id'), '[]'::jsonb),
    'sentToday', (select count(*) from sticker_sends where from_id = auth.uid() and public.life_day(created_at) = public.life_day(now())),
    'received', coalesce((select jsonb_agg(jsonb_build_object('sticker', s.sticker, 'from', p.username) order by s.id)
                            from sticker_sends s join profiles p on p.id = s.from_id where s.to_id = auth.uid() and not s.seen), '[]'::jsonb))
$$;
grant execute on function public.my_album() to authenticated;

create or replace function public.seen_stickers() returns void
language sql security definer set search_path = public as $$ update sticker_sends set seen = true where to_id = auth.uid() and not seen $$;
grant execute on function public.seen_stickers() to authenticated;

/** Who among my friends has a spare of this sticker (for asking). */
create or replace function public.friends_with_spare(p_sticker text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username) order by p.username), '[]'::jsonb)
    from friendships f join profiles p on p.id = case when f.user_id = auth.uid() then f.friend_id else f.user_id end
    join sticker_owned o on o.user_id = p.id and o.album = album_cfg() ->> 'id' and o.sticker = p_sticker and o.n >= 2
   where f.status = 'accepted' and auth.uid() in (f.user_id, f.friend_id)
$$;
grant execute on function public.friends_with_spare(text) to authenticated;

/** Send a spare (duplicate) sticker to a friend. Gold (5-star) stickers only on gold trade weekends. */
create or replace function public.send_sticker(p_to uuid, p_sticker text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a text := album_cfg() ->> 'id'; st int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not public.album_active() then raise exception 'album_closed'; end if;
  if p_to is null or p_to = me or public.social_blocked(me, p_to) then raise exception 'invalid_recipient'; end if;
  if public.friend_status(me, p_to) is distinct from 'friends' then raise exception 'friends_only'; end if;
  select stars into st from album_stickers() where sticker = p_sticker;
  if st is null then raise exception 'unknown_sticker'; end if;
  if st = 5 and not public.gold_trade_open() then raise exception 'gold_locked'; end if;
  if (select count(*) from sticker_sends where from_id = me and public.life_day(created_at) = public.life_day(now())) >= (album_cfg() ->> 'sendsPerDay')::int then
    raise exception 'send_limit';
  end if;
  update sticker_owned set n = n - 1 where user_id = me and album = a and sticker = p_sticker and n >= 2;
  if not found then raise exception 'no_spare'; end if;
  insert into sticker_owned (user_id, album, sticker, n) values (p_to, a, p_sticker, 1)
    on conflict (user_id, album, sticker) do update set n = sticker_owned.n + 1;
  insert into sticker_sends (from_id, to_id, album, sticker) values (me, p_to, a, p_sticker);
  perform public.album_check_sets(p_to);
  return jsonb_build_object('ok', true);
end $$;
grant execute on function public.send_sticker(uuid, text) to authenticated;

-- A pack for each day's login and each weekly quest collected.
create or replace function public.packs_from_login() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.grant_sticker_packs(new.user_id, coalesce((album_cfg() -> 'packsFrom' ->> 'login')::int, 0)); return new; end $$;
drop trigger if exists packs_from_login on public.login_days;
create trigger packs_from_login after insert on public.login_days for each row execute function public.packs_from_login();

create or replace function public.packs_from_quest() returns trigger
language plpgsql security definer set search_path = public as $$
begin perform public.grant_sticker_packs(new.user_id, coalesce((album_cfg() -> 'packsFrom' ->> 'weeklyQuest')::int, 0)); return new; end $$;
drop trigger if exists packs_from_quest on public.weekly_quest_claims;
create trigger packs_from_quest after insert on public.weekly_quest_claims for each row execute function public.packs_from_quest();

-- ---------------------------------------------------------------- help requests (M-6)

create table if not exists public.help_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null default 'energy' check (kind in ('energy')),
  helpers uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists help_requests_user on public.help_requests (user_id, created_at desc);
alter table public.help_requests enable row level security;
drop policy if exists "see own help" on public.help_requests;
create policy "see own help" on public.help_requests for select using (user_id = auth.uid());

/** My help request for energy (a new one at most every requestEveryHours). Its id goes in the WhatsApp link. */
create or replace function public.ask_for_energy() returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); h help_requests;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into h from help_requests where user_id = me and kind = 'energy'
     and created_at > now() - make_interval(hours => (engagement() -> 'help' ->> 'requestEveryHours')::int) order by id desc limit 1;
  if h.id is not null then return h.id; end if;
  insert into help_requests (user_id, kind) values (me, 'energy') returning id into h.id;
  return h.id;
end $$;
grant execute on function public.ask_for_energy() to authenticated;

create or replace function public.help_request_info(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', h.id, 'kind', h.kind, 'username', p.username, 'mine', h.user_id = auth.uid(),
           'helped', auth.uid() = any (h.helpers), 'full', cardinality(h.helpers) >= (engagement() -> 'help' ->> 'helpsPerRequest')::int,
           'energy', (engagement() -> 'help' ->> 'energyPerHelp')::int)
    from help_requests h join profiles p on p.id = h.user_id where h.id = p_id
$$;
grant execute on function public.help_request_info(bigint) to authenticated;

/** Help a player: they get energy; the helper gets a few Gems (and their first help of the day, a sticker pack). */
create or replace function public.give_help(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); h help_requests; cfg jsonb := engagement() -> 'help'; today int; gems int := 0;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into h from help_requests where id = p_id for update;
  if h.id is null then raise exception 'unknown_request'; end if;
  if h.user_id = me then raise exception 'own_request'; end if;
  if public.social_blocked(me, h.user_id) then raise exception 'invalid_recipient'; end if;
  if me = any (h.helpers) then raise exception 'already_helped'; end if;
  if cardinality(h.helpers) >= (cfg ->> 'helpsPerRequest')::int then raise exception 'request_full'; end if;
  update help_requests set helpers = helpers || me where id = p_id;
  perform public.energy_change(h.user_id, (cfg ->> 'energyPerHelp')::int);
  select count(*) into today from gem_ledger where user_id = me and kind = 'help' and public.life_day(created_at) = public.life_day(now());
  if today < (cfg ->> 'helperDailyCap')::int then
    gems := (cfg ->> 'helperGems')::int;
    perform public.gem_move(me, gems, 'help', 'Helped a friend', 'help:' || p_id);
    if today = 0 then perform public.grant_sticker_packs(me, coalesce((album_cfg() -> 'packsFrom' ->> 'firstHelpOfDay')::int, 0)); end if;
  end if;
  return jsonb_build_object('gems', gems, 'energy', (cfg ->> 'energyPerHelp')::int);
end $$;
grant execute on function public.give_help(bigint) to authenticated;

-- ---------------------------------------------------------------- party crashes (M-7) and shields (M-8)

create table if not exists public.crashes (
  id bigint generated always as identity primary key,
  attacker uuid not null references public.profiles (id) on delete cascade,
  target uuid not null references public.profiles (id) on delete cascade,
  amount bigint not null default 0,
  shielded boolean not null default false,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists crashes_target on public.crashes (target, created_at desc);
create index if not exists crashes_attacker on public.crashes (attacker, created_at desc);
alter table public.crashes enable row level security;
drop policy if exists "see own crashes" on public.crashes;
create policy "see own crashes" on public.crashes for select using (auth.uid() in (attacker, target));

/** Crash a friend's party: a shield blocks it; otherwise you take a small share of their game AED (capped). */
create or replace function public.crash_player(p_target uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'crash'; d int := public.life_day(now()); bal bigint; amt bigint; sh int; e energy_state; cid bigint; tname text; mname text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_target is null or p_target = me or public.social_blocked(me, p_target) then raise exception 'invalid_target'; end if;
  if coalesce((cfg ->> 'friendsOnly')::boolean, true) and public.friend_status(me, p_target) is distinct from 'friends' then raise exception 'friends_only'; end if;
  if (select count(*) from crashes where attacker = me and target = p_target and public.life_day(created_at) = d) >= (cfg ->> 'perTargetPerDay')::int then raise exception 'crashed_today'; end if;
  if (select count(*) from crashes where target = p_target and public.life_day(created_at) = d) >= (cfg ->> 'receivedPerDay')::int then raise exception 'target_tired'; end if;
  select username into tname from profiles where id = p_target;
  select username into mname from profiles where id = me;
  e := public.energy_row(p_target);
  sh := public.shields_now(p_target);
  if sh > 0 then
    update energy_state set shields = sh - 1,
      shields_at = case when sh >= (cfg ->> 'shieldCap')::int then now() else shields_at + make_interval(hours => (sh - e.shields) * (cfg ->> 'shieldEveryHours')::int) end
      where user_id = p_target;
    insert into crashes (attacker, target, shielded) values (me, p_target, true) returning id into cid;
    return jsonb_build_object('shielded', true, 'amount', 0, 'target', tname);
  end if;
  select balance into bal from profiles where id = p_target for update;
  amt := least((cfg ->> 'maxAed')::bigint, floor(greatest(0, coalesce(bal, 0)) * (cfg ->> 'pctOfCash')::numeric / 100)::bigint);
  insert into crashes (attacker, target, amount) values (me, p_target, amt) returning id into cid;
  if amt > 0 then
    perform coin_move(p_target, -amt, 'spend', 'Party crash by @' || mname, 'crash:' || cid);
    perform coin_move(me, amt, 'transfer_in', 'Crashed @' || tname || '''s party', 'crash:' || cid);
  end if;
  return jsonb_build_object('shielded', false, 'amount', amt, 'target', tname);
end $$;
grant execute on function public.crash_player(uuid) to authenticated;

create or replace function public.my_crashes() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'shields', public.shields_now(auth.uid()), 'shieldCap', (engagement() -> 'crash' ->> 'shieldCap')::int,
    'new', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'from', p.username, 'fromId', c.attacker, 'amount', c.amount, 'shielded', c.shielded, 'at', c.created_at) order by c.id)
                       from crashes c join profiles p on p.id = c.attacker where c.target = auth.uid() and not c.seen), '[]'::jsonb),
    'crashedToday', coalesce((select jsonb_agg(distinct target) from crashes where attacker = auth.uid() and public.life_day(created_at) = public.life_day(now())), '[]'::jsonb))
$$;
grant execute on function public.my_crashes() to authenticated;

create or replace function public.seen_crashes() returns void
language sql security definer set search_path = public as $$ update crashes set seen = true where target = auth.uid() and not seen $$;
grant execute on function public.seen_crashes() to authenticated;

-- ---------------------------------------------------------------- the karak café (merge-2)

create table if not exists public.cafe_state (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  board jsonb,
  order_seq int not null default 3,
  open_orders int[] not null default '{0,1,2}',
  orders_done int not null default 0,
  stars int not null default 0 check (stars >= 0),
  energy_spent bigint not null default 0,
  cost_claimed bigint not null default 0,
  scene int not null default 0,
  reno jsonb not null default '{}'::jsonb,
  piggy int not null default 0,
  slots int not null default 6,
  updated_at timestamptz not null default now()
);
alter table public.cafe_state enable row level security;
drop policy if exists "see own cafe" on public.cafe_state;
create policy "see own cafe" on public.cafe_state for select using (user_id = auth.uid());

create or replace function public.cafe_cfg() returns jsonb language sql stable set search_path = public as $$ select engagement() -> 'cafe' $$;

/** Customer order n for a player: 1–2 items (a chain and a level) that grow harder as they go; the same every time. */
create or replace function public.cafe_order(p_user uuid, n int) returns jsonb
language sql stable set search_path = public as $$
  with h as (select ('x' || substr(md5(p_user::text || ':' || n), 1, 8))::bit(32)::bigint v),
  lv as (select least(8, 2 + n / 6) top),
  items as (
    select k, (array['drinks', 'bakery', 'sweets'])[1 + ((h.v >> (k * 5)) % 3)::int] chain,
           greatest(1, lv.top - ((h.v >> (k * 5 + 2)) % 3)::int) lvl
      from h, lv, generate_series(0, case when n < 5 then 0 else ((h.v >> 20) % 2)::int end) k
  )
  select jsonb_build_object('n', n,
    'items', jsonb_agg(jsonb_build_object('chain', chain, 'level', lvl) order by k),
    'cost', sum(power(2, lvl - 1))::int,
    'stars', sum(((cafe_cfg() -> 'orderStarsByLevel') ->> (lvl - 1))::int)::int,
    'aed', (sum(power(2, lvl - 1)) * (cafe_cfg() ->> 'orderAedPerTap')::int)::bigint,
    'customer', (array['noor', 'karim', 'lina', 'omar', 'zara'])[1 + (n % 5)])
  from items
$$;

create or replace function public.cafe_row(p_user uuid) returns cafe_state
language plpgsql security definer set search_path = public as $$
declare c cafe_state;
begin
  insert into cafe_state (user_id, slots) values (p_user, (cafe_cfg() ->> 'freeSlots')::int) on conflict do nothing;
  select * into c from cafe_state where user_id = p_user for update;
  return c;
end $$;
revoke all on function public.cafe_row(uuid) from public, anon, authenticated;

create or replace function public.my_cafe() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  return jsonb_build_object('board', c.board, 'stars', c.stars, 'scene', c.scene, 'reno', c.reno, 'piggy', c.piggy, 'slots', c.slots,
    'ordersDone', c.orders_done, 'energy', public.energy_now(me), 'gems', public.gem_total(me),
    'energyAt', (select at from energy_state where user_id = me),
    'orders', (select jsonb_agg(public.cafe_order(me, o) order by o) from unnest(c.open_orders) o),
    'piggyPending', exists (select 1 from payments where user_id = me and purpose = 'piggy' and status in ('requires_payment', 'processing') and created_at > now() - interval '1 day'));
end $$;
grant execute on function public.my_cafe() to authenticated;

/** Taps on generators (sent in batches): each costs one energy. Returns the energy left. */
create or replace function public.cafe_tap(p_taps int) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); left_ int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if coalesce(p_taps, 0) < 1 or p_taps > 60 then raise exception 'invalid_taps'; end if;
  perform public.cafe_row(me);
  left_ := public.energy_change(me, -p_taps);
  update cafe_state set energy_spent = energy_spent + p_taps, updated_at = now() where user_id = me;
  return left_;
end $$;
grant execute on function public.cafe_tap(int) to authenticated;

/** Save the board (items and generators are the player's own; orders, energy and rewards are checked here). */
create or replace function public.cafe_save(p_board jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  if length(p_board::text) > 20000 then raise exception 'board_too_big'; end if;
  perform public.cafe_row(auth.uid());
  update cafe_state set board = p_board, updated_at = now() where user_id = auth.uid();
end $$;
grant execute on function public.cafe_save(jsonb) to authenticated;

/** Serve an open order. The energy spent so far must cover what all served orders needed (taps make level-1 items). */
create or replace function public.cafe_serve(p_order int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; o jsonb; cfg jsonb := cafe_cfg(); paid bigint; pack boolean := false;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  if not (p_order = any (c.open_orders)) then raise exception 'not_open'; end if;
  o := public.cafe_order(me, p_order);
  if c.energy_spent * 100 < (c.cost_claimed + (o ->> 'cost')::int) * (cfg ->> 'energyCheckPct')::int then raise exception 'not_made'; end if;
  update cafe_state set open_orders = array_remove(open_orders, p_order) || order_seq, order_seq = order_seq + 1,
         orders_done = orders_done + 1, stars = stars + (o ->> 'stars')::int, cost_claimed = cost_claimed + (o ->> 'cost')::int,
         piggy = least((cfg -> 'piggy' ->> 'cap')::int, piggy + (cfg -> 'piggy' ->> 'gemsPerOrder')::int), updated_at = now()
   where user_id = me returning * into c;
  paid := earn_scaled((o ->> 'aed')::bigint, 'cafe:' || p_order);
  perform coin_move(me, (o ->> 'aed')::bigint, 'grant', 'Café order for ' || (o ->> 'customer'), 'cafe:' || p_order);
  perform public.season_xp_add(me, 5, 'cafe:' || p_order);
  if coalesce((album_cfg() -> 'packsFrom' ->> 'cafeOrdersEvery')::int, 0) > 0
     and c.orders_done % (album_cfg() -> 'packsFrom' ->> 'cafeOrdersEvery')::int = 0 then
    perform public.grant_sticker_packs(me, 1); pack := public.album_active();
  end if;
  return jsonb_build_object('stars', (o ->> 'stars')::int, 'aed', paid, 'pack', pack, 'piggy', c.piggy, 'orders', (select jsonb_agg(public.cafe_order(me, x) order by x) from unnest(c.open_orders) x));
end $$;
grant execute on function public.cafe_serve(int) to authenticated;

/** Unlock the next story scene with stars. */
create or replace function public.cafe_next_scene() returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; cost int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  cost := ((cafe_cfg() -> 'scenes') ->> c.scene)::int;
  if cost is null then raise exception 'story_done'; end if;
  if c.stars < cost then raise exception 'not_enough_stars'; end if;
  update cafe_state set stars = stars - cost, scene = scene + 1 where user_id = me;
  return c.scene + 1;
end $$;
grant execute on function public.cafe_next_scene() to authenticated;

/** Renovate one part of the café in a chosen style, with stars. */
create or replace function public.cafe_renovate(p_step text, p_option int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; st jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  select x into st from jsonb_array_elements(cafe_cfg() -> 'renovation') x where x ->> 'id' = p_step;
  if st is null or p_option < 0 or p_option >= jsonb_array_length(st -> 'options') then raise exception 'unknown_step'; end if;
  if c.reno ? p_step then raise exception 'already_done'; end if;
  if c.stars < (st ->> 'cost')::int then raise exception 'not_enough_stars'; end if;
  update cafe_state set stars = stars - (st ->> 'cost')::int, reno = reno || jsonb_build_object(p_step, p_option) where user_id = me returning * into c;
  return c.reno;
end $$;
grant execute on function public.cafe_renovate(text, int) to authenticated;

/** Gem spends on the board: a bubble item (its level × gemsPerLevel), skipping a generator's recharge, an extra slot. */
create or replace function public.cafe_buy(p_what text, p_n int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := cafe_cfg(); c cafe_state; price int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  if p_what = 'bubble' then
    if p_n < (cfg -> 'bubble' ->> 'fromLevel')::int or p_n > 8 then raise exception 'invalid'; end if;
    price := p_n * (cfg -> 'bubble' ->> 'gemsPerLevel')::int;
  elsif p_what = 'skip' then
    if p_n < 1 or p_n > (cfg ->> 'rechargeMinutes')::int then raise exception 'invalid'; end if;
    price := ceil(p_n / 10.0)::int * (cfg ->> 'skipGemsPer10Min')::int;
  elsif p_what = 'slot' then
    if c.slots >= (cfg ->> 'maxSlots')::int then raise exception 'max_slots'; end if;
    price := (cfg ->> 'slotGems')::int;
  else raise exception 'invalid'; end if;
  perform public.gem_move(me, -price, 'cafe', 'Café: ' || p_what, null);
  if p_what = 'slot' then update cafe_state set slots = slots + 1 where user_id = me; end if;
  return jsonb_build_object('gems', public.gem_total(me), 'price', price);
end $$;
grant execute on function public.cafe_buy(text, int) to authenticated;

/** Break the piggy bank: the Gems inside are shown before paying, and become the player's (bought) Gems. */
create or replace function public.create_piggy_payment() returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; cfg jsonb := cafe_cfg() -> 'piggy'; p uuid;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  if c.piggy < (cfg ->> 'minToBreak')::int then raise exception 'piggy_not_ready'; end if;
  insert into payments (user_id, purpose, ref, description, amount_aed, meta)
    values (me, 'piggy', 'piggy', 'Café piggy bank · ' || c.piggy || ' Gems', (cfg ->> 'priceAed')::numeric, jsonb_build_object('gems', c.piggy))
    returning id into p;
  return p;
end $$;
grant execute on function public.create_piggy_payment() to authenticated;

-- Delivering payments: as before, and a piggy bank empties by what was delivered.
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
    update cafe_state set piggy = greatest(0, piggy - (pay.meta ->> 'gems')::int) where user_id = pay.user_id;
  end if;
  update payments set fulfilled_at = now() where id = p_payment;
end $$;
revoke all on function public.fulfill_payment(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement & monetisation config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (generated by scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); bought AED never counts on Richest (G-5).","gemPacks":[{"id":"handful","name":"Handful of Gems","gems":100,"bonus":0,"priceAed":4.99},{"id":"pouch","name":"Pouch of Gems","gems":400,"bonus":20,"priceAed":18.99},{"id":"bag","name":"Bag of Gems","gems":800,"bonus":80,"priceAed":36.99,"tag":"Popular"},{"id":"chest","name":"Chest of Gems","gems":1600,"bonus":250,"priceAed":74.99},{"id":"vault","name":"Vault of Gems","gems":4000,"bonus":800,"priceAed":184.99,"tag":"Best value"}],"firstPurchaseDouble":true,"starter":{"name":"Starter Pack","priceAed":4.99,"gems":300,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":1200,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":1500,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":100,"aed":50000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":1400,"availability":"rotation","look":{"color":"#d4af37"}},"emote:shop:applause":{"name":"Applause","rarity":"common","gems":80,"availability":"always","look":{"clip":"clap","fx":"👏"},"aed":30000},"emote:shop:salute":{"name":"Salute","rarity":"common","gems":80,"availability":"always","look":{"clip":"wave","fx":"🫡"},"aed":30000},"emote:shop:hearts":{"name":"Hearts","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"💖"}},"emote:shop:dabke":{"name":"Dabke","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"dance","fx":"🪘"}},"emote:shop:toast":{"name":"Mocktail toast","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"🥤"}},"emote:shop:khaleeji":{"name":"Khaleeji hair dance","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"dance","fx":"💃"}},"emote:shop:fireworks":{"name":"Fireworks","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"clap","fx":"🎆"}},"emote:shop:moneyrain":{"name":"Make it rain","rarity":"legendary","gems":1200,"availability":"rotation","look":{"clip":"clap","fx":"💸"}},"title:s2:bargain":{"name":"Bargain Hunter","rarity":"common","gems":0,"availability":"season","season":"s2"},"title:s2:shopper":{"name":"Festival Shopper","rarity":"rare","gems":0,"availability":"season","season":"s2"},"title:s2:royalty":{"name":"Mall Royalty","rarity":"epic","gems":0,"availability":"season","season":"s2"},"title:s2:legend":{"name":"Festival Legend","rarity":"legendary","gems":0,"availability":"season","season":"s2"},"tag:s2:lights":{"name":"Festival Lights tag","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#f472b6,#facc15)","fg":"#3b0764"}},"tag:s2:shopper":{"name":"Big Shopper tag","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#7c3aed,#db2777)","fg":"#ffffff"}},"tag:s2:gold":{"name":"Festival Gold tag","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#fef08a,#f59e0b,#be185d)","fg":"#3b0764","shine":true}},"frame:s2:confetti":{"name":"Confetti frame","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"color":"#ec4899"}},"frame:s2:lantern":{"name":"Lantern frame","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#f59e0b"}},"frame:s2:fireworks":{"name":"Festival Fireworks frame","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"color":"#a855f7","shine":true}},"emote:s2:bags":{"name":"Shopping spree","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🛍️"}},"emote:s2:confetti":{"name":"Confetti pop","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"clip":"clap","fx":"🎊"}},"emote:s2:spin":{"name":"Fireworks spin","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🎇"}},"paint:s2:magenta":{"name":"Festival Magenta paint","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#c026d3"}},"frame:album:a1":{"name":"Album Master frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#22d3ee","shine":true}}},"dailyLogin":{"cycle":[{"gems":5,"xp":15},{"aed":5000,"xp":15},{"gems":10,"xp":15},{"aed":10000,"xp":15},{"gems":15,"xp":15},{"aed":20000,"xp":15},{"gems":40,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"gems":100,"item":"tag:shop:streak-30"},"60":{"gems":200,"item":"title:shop:devoted"},"100":{"gems":500,"item":"frame:shop:century"}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":15,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":20,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":15,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":20,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":10,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":15,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":10,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":15,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":10,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":15,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":20,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":10,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":20,"xp":60}]},"seasonPass":{"s2":{"tiers":100,"xpPerTier":60,"passGems":950,"skipGems":150,"maxSkips":25,"free":[{"tier":3,"gems":5},{"tier":6,"aed":20000},{"tier":9,"gems":5},{"tier":12,"aed":20000},{"tier":15,"item":"title:s2:bargain"},{"tier":18,"gems":5},{"tier":21,"aed":20000},{"tier":24,"gems":5},{"tier":27,"aed":20000},{"tier":30,"item":"tag:s2:lights"},{"tier":33,"gems":5},{"tier":36,"aed":20000},{"tier":39,"gems":5},{"tier":42,"aed":20000},{"tier":45,"item":"frame:s2:confetti"},{"tier":48,"gems":5},{"tier":51,"aed":20000},{"tier":54,"gems":5},{"tier":57,"aed":20000},{"tier":60,"item":"emote:s2:bags"},{"tier":63,"gems":5},{"tier":66,"aed":20000},{"tier":69,"gems":5},{"tier":72,"aed":20000},{"tier":75,"item":"title:s2:shopper"},{"tier":78,"gems":5},{"tier":81,"aed":20000},{"tier":84,"gems":5},{"tier":87,"aed":20000},{"tier":90,"item":"emote:shop:applause"},{"tier":93,"gems":5},{"tier":96,"aed":20000},{"tier":99,"gems":5}],"premium":[{"tier":1,"aed":25000},{"tier":2,"aed":25000},{"tier":3,"gems":20},{"tier":4,"aed":25000},{"tier":5,"gems":50},{"tier":6,"gems":20},{"tier":7,"aed":25000},{"tier":8,"aed":25000},{"tier":9,"gems":20},{"tier":10,"item":"frame:s2:lantern"},{"tier":11,"aed":25000},{"tier":12,"gems":20},{"tier":13,"aed":25000},{"tier":14,"aed":25000},{"tier":15,"gems":50},{"tier":16,"aed":25000},{"tier":17,"aed":25000},{"tier":18,"gems":20},{"tier":19,"aed":25000},{"tier":20,"item":"title:s2:royalty"},{"tier":21,"gems":20},{"tier":22,"aed":25000},{"tier":23,"aed":25000},{"tier":24,"gems":20},{"tier":25,"gems":50},{"tier":26,"aed":25000},{"tier":27,"gems":20},{"tier":28,"aed":25000},{"tier":29,"aed":25000},{"tier":30,"item":"emote:s2:confetti"},{"tier":31,"aed":25000},{"tier":32,"aed":25000},{"tier":33,"gems":20},{"tier":34,"aed":25000},{"tier":35,"gems":50},{"tier":36,"gems":20},{"tier":37,"aed":25000},{"tier":38,"aed":25000},{"tier":39,"gems":20},{"tier":40,"item":"tag:s2:shopper"},{"tier":41,"aed":25000},{"tier":42,"gems":20},{"tier":43,"aed":25000},{"tier":44,"aed":25000},{"tier":45,"gems":50},{"tier":46,"aed":25000},{"tier":47,"aed":25000},{"tier":48,"gems":20},{"tier":49,"aed":25000},{"tier":50,"item":"paint:s2:magenta"},{"tier":51,"gems":20},{"tier":52,"aed":25000},{"tier":53,"aed":25000},{"tier":54,"gems":20},{"tier":55,"gems":50},{"tier":56,"aed":25000},{"tier":57,"gems":20},{"tier":58,"aed":25000},{"tier":59,"aed":25000},{"tier":60,"item":"emote:s2:spin"},{"tier":61,"aed":25000},{"tier":62,"aed":25000},{"tier":63,"gems":20},{"tier":64,"aed":25000},{"tier":65,"gems":50},{"tier":66,"gems":20},{"tier":67,"aed":25000},{"tier":68,"aed":25000},{"tier":69,"gems":20},{"tier":70,"item":"title:s2:legend"},{"tier":71,"aed":25000},{"tier":72,"gems":20},{"tier":73,"aed":25000},{"tier":74,"aed":25000},{"tier":75,"gems":50},{"tier":76,"aed":25000},{"tier":77,"aed":25000},{"tier":78,"gems":20},{"tier":79,"aed":25000},{"tier":80,"item":"tag:s2:gold"},{"tier":81,"gems":20},{"tier":82,"aed":25000},{"tier":83,"aed":25000},{"tier":84,"gems":20},{"tier":85,"gems":50},{"tier":86,"aed":25000},{"tier":87,"gems":20},{"tier":88,"aed":25000},{"tier":89,"aed":25000},{"tier":90,"item":"emote:shop:khaleeji"},{"tier":91,"aed":25000},{"tier":92,"aed":25000},{"tier":93,"gems":20},{"tier":94,"aed":25000},{"tier":95,"gems":50},{"tier":96,"gems":20},{"tier":97,"aed":25000},{"tier":98,"aed":25000},{"tier":99,"gems":20},{"tier":100,"item":"frame:s2:fireworks"}]}},"gifting":{"friendsOnly":true,"noteMax":80},"energy":{"cap":50,"overfillCap":200,"regenMinutes":6,"start":50},"album":{"id":"a1","name":"Dubai Life Album · Season 2","starts":"2026-11-30T00:00:00Z","ends":"2027-02-08T05:00:00Z","packSize":4,"starWeights":{"1":60,"2":25,"3":10,"4":4,"5":1},"goldTradeWindows":[["2026-12-19T05:00:00Z","2026-12-21T19:00:00Z"],["2027-01-23T05:00:00Z","2027-01-25T19:00:00Z"]],"sendsPerDay":10,"packsFrom":{"login":1,"weeklyQuest":1,"cafeOrdersEvery":3,"firstHelpOfDay":1},"setReward":{"gems":15,"aed":20000},"albumReward":{"gems":200,"item":"frame:album:a1"},"sets":[{"id":"landmarks","name":"Landmarks","icon":"🏙️","stickers":[{"id":"landmarks-1","name":"Dubai Fountain","stars":1},{"id":"landmarks-2","name":"Jumeirah Mosque","stars":1},{"id":"landmarks-3","name":"Al Fahidi wind towers","stars":1},{"id":"landmarks-4","name":"Dubai Frame","stars":1},{"id":"landmarks-5","name":"Ain Dubai","stars":2},{"id":"landmarks-6","name":"Atlantis The Palm","stars":2},{"id":"landmarks-7","name":"Museum of the Future","stars":3},{"id":"landmarks-8","name":"Burj Al Arab","stars":4},{"id":"landmarks-9","name":"Burj Khalifa","stars":5}]},{"id":"cars","name":"Cars","icon":"🏎️","stickers":[{"id":"cars-1","name":"Classic 4x4","stars":1},{"id":"cars-2","name":"Convertible","stars":1},{"id":"cars-3","name":"Dune buggy","stars":1},{"id":"cars-4","name":"Luxury SUV","stars":1},{"id":"cars-5","name":"Limousine","stars":2},{"id":"cars-6","name":"Rally car","stars":2},{"id":"cars-7","name":"Electric hypercar","stars":3},{"id":"cars-8","name":"Police supercar","stars":4},{"id":"cars-9","name":"Gold sports car","stars":5}]},{"id":"travel","name":"Travel","icon":"✈️","stickers":[{"id":"travel-1","name":"Boarding pass","stars":1},{"id":"travel-2","name":"Passport stamp","stars":1},{"id":"travel-3","name":"Window seat","stars":1},{"id":"travel-4","name":"Baggage belt","stars":1},{"id":"travel-5","name":"Duty free bag","stars":2},{"id":"travel-6","name":"Control tower","stars":2},{"id":"travel-7","name":"Airport lounge","stars":3},{"id":"travel-8","name":"Jumbo jet","stars":4},{"id":"travel-9","name":"First class suite","stars":5}]},{"id":"souks","name":"Souks","icon":"🧺","stickers":[{"id":"souks-1","name":"Spice Souk","stars":1},{"id":"souks-2","name":"Textile Souk","stars":1},{"id":"souks-3","name":"Lanterns","stars":1},{"id":"souks-4","name":"Saffron","stars":1},{"id":"souks-5","name":"Abra ride","stars":2},{"id":"souks-6","name":"Perfume Souk","stars":2},{"id":"souks-7","name":"Carpet seller","stars":3},{"id":"souks-8","name":"Dhow","stars":4},{"id":"souks-9","name":"Gold Souk","stars":5}]},{"id":"desert","name":"Desert","icon":"🐪","stickers":[{"id":"desert-1","name":"Dunes","stars":1},{"id":"desert-2","name":"Henna","stars":1},{"id":"desert-3","name":"Sandboarding","stars":1},{"id":"desert-4","name":"Desert camp","stars":1},{"id":"desert-5","name":"Camel","stars":2},{"id":"desert-6","name":"Desert rose","stars":2},{"id":"desert-7","name":"Oryx","stars":3},{"id":"desert-8","name":"Stargazing","stars":4},{"id":"desert-9","name":"Falcon","stars":5}]},{"id":"nights","name":"Night life","icon":"🪩","stickers":[{"id":"nights-1","name":"Neon sign","stars":1},{"id":"nights-2","name":"Mocktail","stars":1},{"id":"nights-3","name":"Late-night shawarma","stars":1},{"id":"nights-4","name":"Karaoke","stars":1},{"id":"nights-5","name":"Dance floor","stars":2},{"id":"nights-6","name":"DJ booth","stars":2},{"id":"nights-7","name":"Laser show","stars":3},{"id":"nights-8","name":"VIP table","stars":4},{"id":"nights-9","name":"Rooftop lounge","stars":5}]},{"id":"food","name":"Food","icon":"🍢","stickers":[{"id":"food-1","name":"Karak","stars":1},{"id":"food-2","name":"Dates","stars":1},{"id":"food-3","name":"Manakish","stars":1},{"id":"food-4","name":"Shawarma","stars":1},{"id":"food-5","name":"Luqaimat","stars":2},{"id":"food-6","name":"Biryani","stars":2},{"id":"food-7","name":"Machboos","stars":3},{"id":"food-8","name":"Kunafa","stars":4},{"id":"food-9","name":"Camel milk ice cream","stars":5}]},{"id":"family","name":"Families","icon":"👨‍👩‍👧","stickers":[{"id":"family-1","name":"School run","stars":1},{"id":"family-2","name":"Family picnic","stars":1},{"id":"family-3","name":"Family car","stars":1},{"id":"family-4","name":"Birthday cake","stars":1},{"id":"family-5","name":"Eid gifts","stars":2},{"id":"family-6","name":"Grandma's majlis","stars":2},{"id":"family-7","name":"New baby","stars":3},{"id":"family-8","name":"Twins","stars":4},{"id":"family-9","name":"Wedding","stars":5}]},{"id":"beach","name":"Beach","icon":"🏖️","stickers":[{"id":"beach-1","name":"Seashell","stars":1},{"id":"beach-2","name":"Sandcastle","stars":1},{"id":"beach-3","name":"Paddle board","stars":1},{"id":"beach-4","name":"Lifeguard tower","stars":1},{"id":"beach-5","name":"Kite Beach","stars":2},{"id":"beach-6","name":"Jet ski","stars":2},{"id":"beach-7","name":"Beach club","stars":3},{"id":"beach-8","name":"JBR beach","stars":4},{"id":"beach-9","name":"Sunset","stars":5}]},{"id":"festival","name":"Shopping Festival","icon":"🛍️","stickers":[{"id":"festival-1","name":"Shopping bags","stars":1},{"id":"festival-2","name":"Sale sign","stars":1},{"id":"festival-3","name":"Gift wrap","stars":1},{"id":"festival-4","name":"Sneakers","stars":1},{"id":"festival-5","name":"Perfume","stars":2},{"id":"festival-6","name":"Mall fountain","stars":2},{"id":"festival-7","name":"Festival lights","stars":3},{"id":"festival-8","name":"Designer bag","stars":4},{"id":"festival-9","name":"Gold necklace","stars":5}]},{"id":"sports","name":"Sports","icon":"⚽","stickers":[{"id":"sports-1","name":"Gym","stars":1},{"id":"sports-2","name":"Padel","stars":1},{"id":"sports-3","name":"Football","stars":1},{"id":"sports-4","name":"Cricket","stars":1},{"id":"sports-5","name":"Golf","stars":2},{"id":"sports-6","name":"Marathon","stars":2},{"id":"sports-7","name":"Boxing","stars":3},{"id":"sports-8","name":"Horse racing","stars":4},{"id":"sports-9","name":"Camel racing","stars":5}]},{"id":"abudhabi","name":"Abu Dhabi","icon":"🕌","stickers":[{"id":"abudhabi-1","name":"Corniche","stars":1},{"id":"abudhabi-2","name":"Mangroves","stars":1},{"id":"abudhabi-3","name":"Saadiyat beach","stars":1},{"id":"abudhabi-4","name":"Theme park","stars":1},{"id":"abudhabi-5","name":"Falcon hospital","stars":2},{"id":"abudhabi-6","name":"Yas track","stars":2},{"id":"abudhabi-7","name":"Qasr Al Watan","stars":3},{"id":"abudhabi-8","name":"Louvre dome","stars":4},{"id":"abudhabi-9","name":"Grand Mosque","stars":5}]},{"id":"doha","name":"Doha","icon":"🇶🇦","stickers":[{"id":"doha-1","name":"Corniche walk","stars":1},{"id":"doha-2","name":"Dhow harbour","stars":1},{"id":"doha-3","name":"Katara","stars":1},{"id":"doha-4","name":"Stadium","stars":1},{"id":"doha-5","name":"Desert sea","stars":2},{"id":"doha-6","name":"The Pearl","stars":2},{"id":"doha-7","name":"Doha skyline","stars":3},{"id":"doha-8","name":"Souq Waqif","stars":4},{"id":"doha-9","name":"Museum of Islamic Art","stars":5}]},{"id":"homes","name":"Homes","icon":"🏡","stickers":[{"id":"homes-1","name":"House keys","stars":1},{"id":"homes-2","name":"Studio flat","stars":1},{"id":"homes-3","name":"Balcony view","stars":1},{"id":"homes-4","name":"Majlis","stars":1},{"id":"homes-5","name":"Smart home","stars":2},{"id":"homes-6","name":"Pool","stars":2},{"id":"homes-7","name":"Villa","stars":3},{"id":"homes-8","name":"Penthouse","stars":4},{"id":"homes-9","name":"Mansion","stars":5}]},{"id":"careers","name":"Careers","icon":"💼","stickers":[{"id":"careers-1","name":"Barista","stars":1},{"id":"careers-2","name":"Office tower","stars":1},{"id":"careers-3","name":"Chef","stars":1},{"id":"careers-4","name":"Real estate agent","stars":1},{"id":"careers-5","name":"Doctor","stars":2},{"id":"careers-6","name":"Lawyer","stars":2},{"id":"careers-7","name":"Tech startup","stars":3},{"id":"careers-8","name":"Pilot","stars":4},{"id":"careers-9","name":"Influencer","stars":5}]},{"id":"learning","name":"Learning","icon":"🎓","stickers":[{"id":"learning-1","name":"Book","stars":1},{"id":"learning-2","name":"Library","stars":1},{"id":"learning-3","name":"Arabic lesson","stars":1},{"id":"learning-4","name":"Coding class","stars":1},{"id":"learning-5","name":"Science lab","stars":2},{"id":"learning-6","name":"Driving licence","stars":2},{"id":"learning-7","name":"Diploma","stars":3},{"id":"learning-8","name":"Graduation cap","stars":4},{"id":"learning-9","name":"Scholarship","stars":5}]},{"id":"love","name":"Love","icon":"💞","stickers":[{"id":"love-1","name":"Roses","stars":1},{"id":"love-2","name":"Love letter","stars":1},{"id":"love-3","name":"First date","stars":1},{"id":"love-4","name":"Dinner for two","stars":1},{"id":"love-5","name":"Dance","stars":2},{"id":"love-6","name":"Engagement party","stars":2},{"id":"love-7","name":"Proposal ring","stars":3},{"id":"love-8","name":"Honeymoon","stars":4},{"id":"love-9","name":"Anniversary","stars":5}]},{"id":"money","name":"Money","icon":"💰","stickers":[{"id":"money-1","name":"Wallet","stars":1},{"id":"money-2","name":"Bank card","stars":1},{"id":"money-3","name":"Savings jar","stars":1},{"id":"money-4","name":"Payday","stars":1},{"id":"money-5","name":"Piggy bank","stars":2},{"id":"money-6","name":"Stock chart","stars":2},{"id":"money-7","name":"Cash drop","stars":3},{"id":"money-8","name":"Gold bar","stars":4},{"id":"money-9","name":"Diamond","stars":5}]},{"id":"seasons","name":"Seasons","icon":"🌙","stickers":[{"id":"seasons-1","name":"Fog morning","stars":1},{"id":"seasons-2","name":"Rain day","stars":1},{"id":"seasons-3","name":"Winter breeze","stars":1},{"id":"seasons-4","name":"Summer heat","stars":1},{"id":"seasons-5","name":"Diwali lights","stars":2},{"id":"seasons-6","name":"Ramadan lantern","stars":2},{"id":"seasons-7","name":"Eid moon","stars":3},{"id":"seasons-8","name":"National Day flag","stars":4},{"id":"seasons-9","name":"New Year fireworks","stars":5}]},{"id":"legends","name":"Legends","icon":"👑","stickers":[{"id":"legends-1","name":"City star","stars":1},{"id":"legends-2","name":"Party legend","stars":1},{"id":"legends-3","name":"Big giver","stars":1},{"id":"legends-4","name":"Marathon medal","stars":1},{"id":"legends-5","name":"Champion belt","stars":2},{"id":"legends-6","name":"Richest trophy","stars":2},{"id":"legends-7","name":"Top user crown","stars":3},{"id":"legends-8","name":"Golden visa","stars":4},{"id":"legends-9","name":"Dubai Life legend","stars":5}]}]},"help":{"energyPerHelp":5,"helpsPerRequest":3,"requestEveryHours":8,"helperGems":2,"helperDailyCap":5},"crash":{"pctOfCash":2,"maxAed":20000,"perTargetPerDay":1,"receivedPerDay":3,"shieldCap":3,"shieldEveryHours":24,"friendsOnly":true},"cafe":{"board":{"cols":7,"rows":9},"chains":{"drinks":{"name":"Drinks","generator":"Tea kettle","items":["Tea leaves","Cup of tea","Karak","Saffron karak","Karak flask","Karak tray","Tea set","Golden tea service"],"icons":["🌿","🍵","☕","🧡","🫖","🍶","🫖✨","🏆"]},"bakery":{"name":"Bakery","generator":"Oven","items":["Flour","Dough","Khubz","Manakish","Cheese manakish","Zaatar platter","Bakery basket","Festival bread tower"],"icons":["🌾","🥣","🫓","🍕","🧀","🍽️","🧺","🗼"]},"sweets":{"name":"Sweets","generator":"Sweet stand","items":["Dates","Date pair","Luqaimat","Kunafa slice","Kunafa tray","Baklava box","Sweets platter","Royal sweets tower"],"icons":["🌴","🟤","🍩","🍰","🥮","🎁","🍬","👑"]}},"generatorCharges":12,"rechargeMinutes":30,"skipGemsPer10Min":1,"freeSlots":6,"maxSlots":12,"slotGems":30,"orderAedPerTap":800,"orderStarsByLevel":[1,1,1,1,2,2,3,3],"energyCheckPct":80,"piggy":{"gemsPerOrder":2,"cap":300,"priceAed":9.99,"minToBreak":60},"bubble":{"gemsPerLevel":5,"fromLevel":4},"scenes":[1,1,1,1,2,1,1,2,2,3,1,1,2,1,2,2,2,2,3,3],"renovation":[{"id":"floor","name":"Floor","cost":2,"options":["Sandstone tiles","Marble","Patterned mosaic"]},{"id":"counter","name":"Counter","cost":2,"options":["Wooden counter","Brass counter","Turquoise tiles"]},{"id":"lights","name":"Lights","cost":3,"options":["Lanterns","Neon sign","Crystal chandelier"]},{"id":"seating","name":"Seating","cost":3,"options":["Floor cushions","Cafe stools","Velvet sofas"]},{"id":"sign","name":"Sign","cost":3,"options":["Hand-painted sign","Gold letters","Neon script"]},{"id":"plants","name":"Plants","cost":2,"options":["Date palms","Jasmine","Desert succulents"]},{"id":"terrace","name":"Terrace","cost":4,"options":["Creek view deck","Rooftop terrace","Garden courtyard"]}]}}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
