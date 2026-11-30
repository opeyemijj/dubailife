-- Engagement Phase 4: VIP perks for Dubai Plus (R-5: a monthly Gem allowance and a store discount), crews (SO-2) with
-- chat, weekly crew wars (SO-3) and a weekly crew build (M-9), weekend tournaments in brackets of 50 (M-10), flash boosts
-- (M-11) and live events on UAE dates (F-8). Config: src/data/engagement/engagement.json → vip, crews, tournaments,
-- boosts, liveEvents (copied at the end).

-- ---------------------------------------------------------------- VIP (Dubai Plus)

create or replace function public.store_discount_pct(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  select case when public.is_plus(p_user) then coalesce((engagement() -> 'vip' ->> 'storeDiscountPct')::int, 0) else 0 end
$$;

/** Dubai Plus members collect a Gem allowance once a calendar month (Dubai time). */
create or replace function public.claim_vip_gems() returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); n int := coalesce((engagement() -> 'vip' ->> 'monthlyGems')::int, 0); vref text := 'vip:' || to_char(now() at time zone 'Asia/Dubai', 'YYYYMM');
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not public.is_plus(me) then raise exception 'needs_plus'; end if;
  if exists (select 1 from gem_ledger g where g.user_id = me and g.ref = vref and g.delta > 0) then raise exception 'already_claimed'; end if;
  perform public.gem_move(me, n, 'vip', 'Dubai Plus monthly Gems', vref);
  return n;
end $$;
grant execute on function public.claim_vip_gems() to authenticated;

create or replace function public.vip_gems_claimed() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from gem_ledger where user_id = auth.uid() and ref = 'vip:' || to_char(now() at time zone 'Asia/Dubai', 'YYYYMM') and delta > 0)
$$;
grant execute on function public.vip_gems_claimed() to authenticated;

-- ---------------------------------------------------------------- crews

create table if not exists public.crews (
  id bigint generated always as identity primary key,
  name text not null,
  badge text not null,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  open boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists crews_name on public.crews (lower(name));
create table if not exists public.crew_members (
  crew_id bigint not null references public.crews (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (crew_id, user_id)
);
create unique index if not exists crew_members_one on public.crew_members (user_id);
create table if not exists public.crew_messages (
  id bigint generated always as identity primary key,
  crew_id bigint not null references public.crews (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now()
);
create index if not exists crew_messages_crew on public.crew_messages (crew_id, id desc);
create table if not exists public.crew_builds (
  crew_id bigint not null references public.crews (id) on delete cascade,
  week int not null,
  energy int not null default 0,
  primary key (crew_id, week)
);
create table if not exists public.crew_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  week int not null,
  what text not null,                    -- 'war' or 'build:<milestone index>'
  created_at timestamptz not null default now(),
  primary key (user_id, week, what)
);
alter table public.crews enable row level security;
alter table public.crew_members enable row level security;
alter table public.crew_messages enable row level security;
alter table public.crew_builds enable row level security;
alter table public.crew_claims enable row level security;
drop policy if exists "crews are public" on public.crews;
create policy "crews are public" on public.crews for select using (true);
drop policy if exists "crew members are public" on public.crew_members;
create policy "crew members are public" on public.crew_members for select using (true);
drop policy if exists "crew chat for members" on public.crew_messages;
create policy "crew chat for members" on public.crew_messages for select
  using (exists (select 1 from crew_members m where m.crew_id = crew_messages.crew_id and m.user_id = auth.uid()));
drop policy if exists "crew builds are public" on public.crew_builds;
create policy "crew builds are public" on public.crew_builds for select using (true);
drop policy if exists "see own crew claims" on public.crew_claims;
create policy "see own crew claims" on public.crew_claims for select using (user_id = auth.uid());

create or replace function public.my_crew_id(p_user uuid default auth.uid()) returns bigint
language sql stable security definer set search_path = public as $$ select crew_id from crew_members where user_id = p_user $$;

/** A player's points in a league week: league points plus logins, quests and café orders (season XP events). */
create or replace function public.week_points(p_user uuid, w int) returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(points) from score_events where user_id = p_user and week = w), 0)
        + coalesce((select sum(points) from season_xp_events where user_id = p_user and public.week_range(w) @> created_at), 0))::int
$$;
revoke all on function public.week_points(uuid, int) from public, anon, authenticated;

/** Crews ranked by their members' points in a week (members who joined before the week ended). */
create or replace function public.crew_war(w int) returns table (crew_id bigint, points bigint, rank bigint)
language sql stable security definer set search_path = public as $$
  select c.crew_id, sum(public.week_points(c.user_id, w))::bigint pts, rank() over (order by sum(public.week_points(c.user_id, w)) desc)
    from crew_members c where c.joined_at < upper(public.week_range(w)) group by c.crew_id
$$;
revoke all on function public.crew_war(int) from public, anon, authenticated;

create or replace function public.create_crew(p_name text, p_badge text) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := engagement() -> 'crews'; nm text := trim(p_name); cid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.my_crew_id(me) is not null then raise exception 'already_in_crew'; end if;
  if nm is null or length(nm) < 3 or length(nm) > (cfg ->> 'nameMax')::int or nm ~ '(https?://|www\.|\d{6,})' then raise exception 'invalid_name'; end if;
  if not (cfg -> 'badges') ? p_badge then raise exception 'invalid_badge'; end if;
  perform coin_move(me, -(cfg ->> 'createAed')::bigint, 'spend', 'Started the crew ' || nm, 'crew:new');
  insert into crews (name, badge, owner_id) values (nm, p_badge, me) returning id into cid;
  insert into crew_members (crew_id, user_id, role) values (cid, me, 'owner');
  return cid;
exception when unique_violation then raise exception 'name_taken';
end $$;
grant execute on function public.create_crew(text, text) to authenticated;

create or replace function public.join_crew(p_crew bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c crews;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.my_crew_id(me) is not null then raise exception 'already_in_crew'; end if;
  select * into c from crews where id = p_crew for update;
  if c.id is null then raise exception 'unknown_crew'; end if;
  if not c.open then raise exception 'crew_closed'; end if;
  if (select count(*) from crew_members where crew_id = p_crew) >= (engagement() -> 'crews' ->> 'maxMembers')::int then raise exception 'crew_full'; end if;
  insert into crew_members (crew_id, user_id) values (p_crew, me);
end $$;
grant execute on function public.join_crew(bigint) to authenticated;

/** Leave your crew. If the owner leaves, the longest-standing member takes over; an empty crew is closed down. */
create or replace function public.leave_crew() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid bigint := public.my_crew_id(auth.uid()); nxt uuid;
begin
  if cid is null then raise exception 'not_in_crew'; end if;
  delete from crew_members where crew_id = cid and user_id = me;
  select user_id into nxt from crew_members where crew_id = cid order by joined_at limit 1;
  if nxt is null then delete from crews where id = cid;
  elsif (select owner_id from crews where id = cid) = me then
    update crews set owner_id = nxt where id = cid;
    update crew_members set role = 'owner' where crew_id = cid and user_id = nxt;
  end if;
end $$;
grant execute on function public.leave_crew() to authenticated;

create or replace function public.crew_kick(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare cid bigint := public.my_crew_id(auth.uid());
begin
  if cid is null or (select owner_id from crews where id = cid) <> auth.uid() then raise exception 'not_owner'; end if;
  if p_user = auth.uid() then raise exception 'invalid'; end if;
  delete from crew_members where crew_id = cid and user_id = p_user;
end $$;
grant execute on function public.crew_kick(uuid) to authenticated;

create or replace function public.crew_set_open(p_open boolean) returns void
language plpgsql security definer set search_path = public as $$
declare cid bigint := public.my_crew_id(auth.uid());
begin
  if cid is null or (select owner_id from crews where id = cid) <> auth.uid() then raise exception 'not_owner'; end if;
  update crews set open = p_open where id = cid;
end $$;
grant execute on function public.crew_set_open(boolean) to authenticated;

create or replace function public.crew_say(p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare cid bigint := public.my_crew_id(auth.uid()); b text := trim(p_body);
begin
  if cid is null then raise exception 'not_in_crew'; end if;
  if b is null or b = '' or length(b) > (engagement() -> 'crews' ->> 'chatMax')::int then raise exception 'invalid_message'; end if;
  if b ~* '(https?://|www\.)' then raise exception 'no_links'; end if;
  if (select count(*) from crew_messages where user_id = auth.uid() and created_at > now() - interval '1 minute') >= 10 then raise exception 'slow_down'; end if;
  insert into crew_messages (crew_id, user_id, body) values (cid, auth.uid(), b);
end $$;
grant execute on function public.crew_say(text) to authenticated;

/** My crew: members and their points this week, its crew-war rank, the weekly build and what I can collect. */
create or replace function public.my_crew() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); cid bigint := public.my_crew_id(auth.uid()); w int := public.league_week(now()); c crews; b int; ms jsonb := engagement() -> 'crews' -> 'build' -> 'milestones';
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if cid is null then return null; end if;
  select * into c from crews where id = cid;
  b := coalesce((select energy from crew_builds where crew_id = cid and week = w), 0);
  return jsonb_build_object(
    'id', c.id, 'name', c.name, 'badge', c.badge, 'open', c.open, 'mine', c.owner_id = me, 'week', w, 'endsAt', upper(public.week_range(w)),
    'members', (select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'look', p.citizen -> 'look', 'role', m.role, 'points', public.week_points(p.id, w)) order by public.week_points(p.id, w) desc)
                  from crew_members m join profiles p on p.id = m.user_id where m.crew_id = cid),
    'war', (select jsonb_build_object('rank', rank, 'points', points, 'crews', (select count(distinct crew_id) from crew_members)) from public.crew_war(w) where crew_id = cid),
    'lastWar', (select jsonb_build_object('week', w - 1, 'rank', rank, 'claimed', exists (select 1 from crew_claims where user_id = me and week = w - 1 and what = 'war'))
                  from public.crew_war(w - 1) where crew_id = cid),
    'build', jsonb_build_object('name', (engagement() -> 'crews' -> 'build' -> 'names') ->> (w % jsonb_array_length(engagement() -> 'crews' -> 'build' -> 'names')),
               'energy', b, 'milestones', ms,
               'claimed', coalesce((select jsonb_agg(what) from crew_claims where user_id = me and week = w and what like 'build:%'), '[]'::jsonb)),
    'chat', coalesce((select jsonb_agg(x order by (x ->> 'id')::bigint) from (
               select jsonb_build_object('id', m.id, 'username', p.username, 'body', m.body, 'at', m.created_at) x
                 from crew_messages m join profiles p on p.id = m.user_id where m.crew_id = cid order by m.id desc limit 50) t), '[]'::jsonb));
end $$;
grant execute on function public.my_crew() to authenticated;

/** Crews to join (open, with room), best this week first; or search by name. */
create or replace function public.find_crews(p_q text default null) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select jsonb_build_object('id', c.id, 'name', c.name, 'badge', c.badge, 'open', c.open,
             'members', (select count(*) from crew_members m where m.crew_id = c.id), 'points', coalesce(w.points, 0), 'rank', w.rank) x
      from crews c left join public.crew_war(public.league_week(now())) w on w.crew_id = c.id
     where (p_q is null or c.name ilike '%' || p_q || '%')
     order by coalesce(w.points, 0) desc, c.id limit 30) t
$$;
grant execute on function public.find_crews(text) to authenticated;

/** Put energy into this week's crew build. */
create or replace function public.crew_build_give(p_energy int) returns int
language plpgsql security definer set search_path = public as $$
declare cid bigint := public.my_crew_id(auth.uid()); w int := public.league_week(now()); total int;
begin
  if cid is null then raise exception 'not_in_crew'; end if;
  if coalesce(p_energy, 0) < 1 or p_energy > 200 then raise exception 'invalid'; end if;
  perform public.energy_change(auth.uid(), -p_energy);
  insert into crew_builds (crew_id, week, energy) values (cid, w, p_energy)
    on conflict (crew_id, week) do update set energy = crew_builds.energy + excluded.energy returning energy into total;
  return total;
end $$;
grant execute on function public.crew_build_give(int) to authenticated;

/** Collect a crew reward: a build milestone this week ('build:0'…), or last week's crew-war prize ('war'). */
create or replace function public.crew_claim(p_what text) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid bigint := public.my_crew_id(auth.uid()); w int := public.league_week(now()); k int; ms jsonb; gems int; r bigint;
begin
  if cid is null then raise exception 'not_in_crew'; end if;
  if p_what like 'build:%' then
    k := split_part(p_what, ':', 2)::int;
    ms := (engagement() -> 'crews' -> 'build' -> 'milestones') -> k;
    if ms is null then raise exception 'invalid'; end if;
    if coalesce((select energy from crew_builds where crew_id = cid and week = w), 0) < (ms ->> 'energy')::int then raise exception 'not_done'; end if;
    gems := (ms ->> 'gems')::int;
  elsif p_what = 'war' then
    w := w - 1;
    select rank into r from public.crew_war(w) where crew_id = cid;
    gems := ((engagement() -> 'crews' -> 'warPrizes') ->> (coalesce(r, 99) - 1)::int)::int;
    if gems is null then raise exception 'no_prize'; end if;
    if (select joined_at from crew_members where user_id = me) >= upper(public.week_range(w)) then raise exception 'no_prize'; end if;
  else raise exception 'invalid'; end if;
  insert into crew_claims (user_id, week, what) values (me, w, p_what) on conflict do nothing;
  if not found then raise exception 'already_claimed'; end if;
  perform public.gem_move(me, gems, 'crew', 'Crew reward: ' || p_what, 'crew:' || w || ':' || p_what);
  return gems;
end $$;
grant execute on function public.crew_claim(text) to authenticated;

-- ---------------------------------------------------------------- tournaments (M-10)

create table if not exists public.tournament_entries (
  tournament text not null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  bracket int not null,
  joined_at timestamptz not null default now(),
  claimed boolean not null default false,
  primary key (tournament, user_id)
);
create index if not exists tournament_entries_bracket on public.tournament_entries (tournament, bracket);
alter table public.tournament_entries enable row level security;
drop policy if exists "see own entries" on public.tournament_entries;
create policy "see own entries" on public.tournament_entries for select using (user_id = auth.uid());

create or replace function public.tourney_cfg(p_id text) returns jsonb
language sql stable set search_path = public as $$ select t from jsonb_array_elements(engagement() -> 'tournaments') t where t ->> 'id' = p_id $$;

/** A player's score in a tournament, counted from what they did during it. */
create or replace function public.tourney_score(p_id text, p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  with t as (select public.tourney_cfg(p_id) c), r as (select tstzrange((c ->> 'starts')::timestamptz, (c ->> 'ends')::timestamptz) r, c ->> 'metric' m from t)
  select case (select m from r)
    when 'cafe' then (select count(*) from season_xp_events e, r where e.user_id = p_user and e.source like 'cafe:%' and r.r @> e.created_at)
    when 'games' then (select count(*) from game_results g, r where g.user_id = p_user and r.r @> g.created_at)
    when 'flights' then (select count(*) from flights f, r where f.user_id = p_user and f.status = 'landed' and r.r @> f.landed_at)
    else 0 end::int
$$;
revoke all on function public.tourney_score(text, uuid) from public, anon, authenticated;

/** Join a running tournament: you're put in a bracket of up to 50 players who joined around the same time. */
create or replace function public.join_tournament(p_id text) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c jsonb := public.tourney_cfg(p_id); n int; b int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if c is null then raise exception 'unknown_tournament'; end if;
  if now() < (c ->> 'starts')::timestamptz or now() >= (c ->> 'ends')::timestamptz then raise exception 'not_running'; end if;
  select bracket into b from tournament_entries where tournament = p_id and user_id = me;
  if b is not null then return b; end if;
  perform pg_advisory_xact_lock(hashtext('tourney:' || p_id));
  select count(*) into n from tournament_entries where tournament = p_id;
  b := n / (c ->> 'bracket')::int;
  insert into tournament_entries (tournament, user_id, bracket) values (p_id, me, b);
  return b;
end $$;
grant execute on function public.join_tournament(text) to authenticated;

/** A tournament and my bracket's standings. */
create or replace function public.tournament_view(p_id text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := auth.uid(); c jsonb := public.tourney_cfg(p_id); e tournament_entries;
begin
  if c is null then raise exception 'unknown_tournament'; end if;
  select * into e from tournament_entries where tournament = p_id and user_id = me;
  return jsonb_build_object('t', c, 'joined', e.user_id is not null, 'claimed', coalesce(e.claimed, false),
    'standings', case when e.user_id is null then '[]'::jsonb else (
      select coalesce(jsonb_agg(x order by (x ->> 'score')::int desc, x ->> 'username'), '[]'::jsonb) from (
        select jsonb_build_object('id', p.id, 'username', p.username, 'score', public.tourney_score(p_id, p.id), 'me', p.id = me) x
          from tournament_entries t join profiles p on p.id = t.user_id where t.tournament = p_id and t.bracket = e.bracket) s) end);
end $$;
grant execute on function public.tournament_view(text) to authenticated;

/** After a tournament ends, collect your bracket prize (by rank; ties share the better rank). */
create or replace function public.claim_tournament(p_id text) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c jsonb := public.tourney_cfg(p_id); e tournament_entries; mine int; r int; gems int;
begin
  if c is null then raise exception 'unknown_tournament'; end if;
  if now() < (c ->> 'ends')::timestamptz then raise exception 'not_over'; end if;
  select * into e from tournament_entries where tournament = p_id and user_id = me for update;
  if e.user_id is null then raise exception 'not_joined'; end if;
  if e.claimed then raise exception 'already_claimed'; end if;
  mine := public.tourney_score(p_id, me);
  if mine <= 0 then raise exception 'no_prize'; end if;
  select 1 + count(*) into r from tournament_entries t where t.tournament = p_id and t.bracket = e.bracket and public.tourney_score(p_id, t.user_id) > mine;
  gems := ((c -> 'prizes') ->> (r - 1))::int;
  if gems is null then raise exception 'no_prize'; end if;
  update tournament_entries set claimed = true where tournament = p_id and user_id = me;
  perform public.gem_move(me, gems, 'tournament', (c ->> 'name') || ': #' || r, 'tourney:' || p_id);
  return gems;
end $$;
grant execute on function public.claim_tournament(text) to authenticated;

-- ---------------------------------------------------------------- flash boosts (M-11) and live events (F-8)

/** The reward multiplier for an activity right now (2 during its flash boost, else 1). Days: 0 = Sunday, Dubai time. */
create or replace function public.boost_x(p_kind text) returns int
language sql stable set search_path = public as $$
  select coalesce(max((b ->> 'x')::int), 1) from jsonb_array_elements(engagement() -> 'boosts') b, (select now() at time zone 'Asia/Dubai' t) n
   where b ->> 'kind' = p_kind and (b -> 'days') ? extract(dow from n.t)::int::text
     and n.t::time >= make_time((b ->> 'hourGst')::int, 0, 0)
     and n.t::time < make_time((b ->> 'hourGst')::int, 0, 0) + make_interval(mins => (b ->> 'minutes')::int)
$$;
grant execute on function public.boost_x(text) to authenticated;

create table if not exists public.live_event_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  event text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, event)
);
alter table public.live_event_claims enable row level security;
drop policy if exists "see own live claims" on public.live_event_claims;
create policy "see own live claims" on public.live_event_claims for select using (user_id = auth.uid());

/** I was there: collect a live event's reward while it's on. */
create or replace function public.claim_live_event(p_id text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); e jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select x into e from jsonb_array_elements(engagement() -> 'liveEvents') x where x ->> 'id' = p_id;
  if e is null then raise exception 'unknown_event'; end if;
  if now() < (e ->> 'starts')::timestamptz or now() >= (e ->> 'ends')::timestamptz then raise exception 'not_running'; end if;
  insert into live_event_claims (user_id, event) values (me, p_id) on conflict do nothing;
  if not found then raise exception 'already_claimed'; end if;
  perform public.gem_move(me, (e ->> 'gems')::bigint, 'live', e ->> 'name', 'live:' || p_id);
  if e ? 'item' then perform public.grant_cosmetic(me, e ->> 'item', 'live:' || p_id); end if;
  return jsonb_build_object('gems', (e ->> 'gems')::int, 'item', e ->> 'item');
end $$;
grant execute on function public.claim_live_event(text) to authenticated;

/** What's on now: live events (and whether I collected), running tournaments (and whether I joined), active boosts. */
create or replace function public.whats_on() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'live', coalesce((select jsonb_agg(x || jsonb_build_object('claimed', exists (select 1 from live_event_claims c where c.user_id = auth.uid() and c.event = x ->> 'id')))
                        from jsonb_array_elements(engagement() -> 'liveEvents') x
                       where now() >= (x ->> 'starts')::timestamptz and now() < (x ->> 'ends')::timestamptz), '[]'::jsonb),
    'tournaments', coalesce((select jsonb_agg(x || jsonb_build_object('joined', exists (select 1 from tournament_entries e where e.user_id = auth.uid() and e.tournament = x ->> 'id'),
                                                                     'claimed', exists (select 1 from tournament_entries e where e.user_id = auth.uid() and e.tournament = x ->> 'id' and e.claimed)))
                               from jsonb_array_elements(engagement() -> 'tournaments') x
                              where now() < (x ->> 'ends')::timestamptz + interval '7 days' and now() >= (x ->> 'starts')::timestamptz - interval '7 days'), '[]'::jsonb),
    'boosts', coalesce((select jsonb_agg(b) from jsonb_array_elements(engagement() -> 'boosts') b where public.boost_x(b ->> 'kind') > 1), '[]'::jsonb))
$$;
grant execute on function public.whats_on() to authenticated;

-- Café orders pay double AED and stars during a café flash boost (otherwise as in Phase 3).
create or replace function public.cafe_serve(p_order int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; o jsonb; cfg jsonb := cafe_cfg(); paid bigint; pack boolean := false; x int := public.boost_x('cafe'); got int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  if not (p_order = any (c.open_orders)) then raise exception 'not_open'; end if;
  o := public.cafe_order(me, p_order);
  if c.energy_spent * 100 < (c.cost_claimed + (o ->> 'cost')::int) * (cfg ->> 'energyCheckPct')::int then raise exception 'not_made'; end if;
  got := (o ->> 'stars')::int * x;
  update cafe_state set open_orders = array_remove(open_orders, p_order) || order_seq, order_seq = order_seq + 1,
         orders_done = orders_done + 1, stars = stars + (o ->> 'stars')::int * x, cost_claimed = cost_claimed + (o ->> 'cost')::int,
         piggy = least((cfg -> 'piggy' ->> 'cap')::int, piggy + (cfg -> 'piggy' ->> 'gemsPerOrder')::int), updated_at = now()
   where user_id = me returning * into c;
  paid := earn_scaled((o ->> 'aed')::bigint * x, 'cafe:' || p_order);
  perform coin_move(me, (o ->> 'aed')::bigint * x, 'grant', 'Café order for ' || (o ->> 'customer'), 'cafe:' || p_order);
  perform public.season_xp_add(me, 5, 'cafe:' || p_order);
  if coalesce((album_cfg() -> 'packsFrom' ->> 'cafeOrdersEvery')::int, 0) > 0
     and c.orders_done % (album_cfg() -> 'packsFrom' ->> 'cafeOrdersEvery')::int = 0 then
    perform public.grant_sticker_packs(me, 1); pack := public.album_active();
  end if;
  return jsonb_build_object('stars', got, 'aed', paid, 'pack', pack, 'piggy', c.piggy, 'boost', x,
    'orders', (select jsonb_agg(public.cafe_order(me, y) order by y) from unnest(c.open_orders) y));
end $$;
grant execute on function public.cafe_serve(int) to authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement & monetisation config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (generated by scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); bought AED never counts on Richest (G-5).","gemPacks":[{"id":"handful","name":"Handful of Gems","gems":100,"bonus":0,"priceAed":4.99},{"id":"pouch","name":"Pouch of Gems","gems":400,"bonus":20,"priceAed":18.99},{"id":"bag","name":"Bag of Gems","gems":800,"bonus":80,"priceAed":36.99,"tag":"Popular"},{"id":"chest","name":"Chest of Gems","gems":1600,"bonus":250,"priceAed":74.99},{"id":"vault","name":"Vault of Gems","gems":4000,"bonus":800,"priceAed":184.99,"tag":"Best value"}],"firstPurchaseDouble":true,"starter":{"name":"Starter Pack","priceAed":4.99,"gems":300,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":1200,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":1500,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":100,"aed":50000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":1400,"availability":"rotation","look":{"color":"#d4af37"}},"emote:shop:applause":{"name":"Applause","rarity":"common","gems":80,"availability":"always","look":{"clip":"clap","fx":"👏"},"aed":30000},"emote:shop:salute":{"name":"Salute","rarity":"common","gems":80,"availability":"always","look":{"clip":"wave","fx":"🫡"},"aed":30000},"emote:shop:hearts":{"name":"Hearts","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"💖"}},"emote:shop:dabke":{"name":"Dabke","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"dance","fx":"🪘"}},"emote:shop:toast":{"name":"Mocktail toast","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"🥤"}},"emote:shop:khaleeji":{"name":"Khaleeji hair dance","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"dance","fx":"💃"}},"emote:shop:fireworks":{"name":"Fireworks","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"clap","fx":"🎆"}},"emote:shop:moneyrain":{"name":"Make it rain","rarity":"legendary","gems":1200,"availability":"rotation","look":{"clip":"clap","fx":"💸"}},"title:s2:bargain":{"name":"Bargain Hunter","rarity":"common","gems":0,"availability":"season","season":"s2"},"title:s2:shopper":{"name":"Festival Shopper","rarity":"rare","gems":0,"availability":"season","season":"s2"},"title:s2:royalty":{"name":"Mall Royalty","rarity":"epic","gems":0,"availability":"season","season":"s2"},"title:s2:legend":{"name":"Festival Legend","rarity":"legendary","gems":0,"availability":"season","season":"s2"},"tag:s2:lights":{"name":"Festival Lights tag","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#f472b6,#facc15)","fg":"#3b0764"}},"tag:s2:shopper":{"name":"Big Shopper tag","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#7c3aed,#db2777)","fg":"#ffffff"}},"tag:s2:gold":{"name":"Festival Gold tag","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#fef08a,#f59e0b,#be185d)","fg":"#3b0764","shine":true}},"frame:s2:confetti":{"name":"Confetti frame","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"color":"#ec4899"}},"frame:s2:lantern":{"name":"Lantern frame","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#f59e0b"}},"frame:s2:fireworks":{"name":"Festival Fireworks frame","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"color":"#a855f7","shine":true}},"emote:s2:bags":{"name":"Shopping spree","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🛍️"}},"emote:s2:confetti":{"name":"Confetti pop","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"clip":"clap","fx":"🎊"}},"emote:s2:spin":{"name":"Fireworks spin","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🎇"}},"paint:s2:magenta":{"name":"Festival Magenta paint","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#c026d3"}},"frame:album:a1":{"name":"Album Master frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#22d3ee","shine":true}},"badge:live:nd-2026":{"name":"National Day 2026 badge","rarity":"epic","gems":0,"availability":"reward"},"badge:live:ny-2027":{"name":"New Year 2027 badge","rarity":"epic","gems":0,"availability":"reward"}},"dailyLogin":{"cycle":[{"gems":5,"xp":15},{"aed":5000,"xp":15},{"gems":10,"xp":15},{"aed":10000,"xp":15},{"gems":15,"xp":15},{"aed":20000,"xp":15},{"gems":40,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"gems":100,"item":"tag:shop:streak-30"},"60":{"gems":200,"item":"title:shop:devoted"},"100":{"gems":500,"item":"frame:shop:century"}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":15,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":20,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":15,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":20,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":10,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":15,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":10,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":15,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":10,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":15,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":20,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":10,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":20,"xp":60}]},"seasonPass":{"s2":{"tiers":100,"xpPerTier":60,"passGems":950,"skipGems":150,"maxSkips":25,"free":[{"tier":3,"gems":5},{"tier":6,"aed":20000},{"tier":9,"gems":5},{"tier":12,"aed":20000},{"tier":15,"item":"title:s2:bargain"},{"tier":18,"gems":5},{"tier":21,"aed":20000},{"tier":24,"gems":5},{"tier":27,"aed":20000},{"tier":30,"item":"tag:s2:lights"},{"tier":33,"gems":5},{"tier":36,"aed":20000},{"tier":39,"gems":5},{"tier":42,"aed":20000},{"tier":45,"item":"frame:s2:confetti"},{"tier":48,"gems":5},{"tier":51,"aed":20000},{"tier":54,"gems":5},{"tier":57,"aed":20000},{"tier":60,"item":"emote:s2:bags"},{"tier":63,"gems":5},{"tier":66,"aed":20000},{"tier":69,"gems":5},{"tier":72,"aed":20000},{"tier":75,"item":"title:s2:shopper"},{"tier":78,"gems":5},{"tier":81,"aed":20000},{"tier":84,"gems":5},{"tier":87,"aed":20000},{"tier":90,"item":"emote:shop:applause"},{"tier":93,"gems":5},{"tier":96,"aed":20000},{"tier":99,"gems":5}],"premium":[{"tier":1,"aed":25000},{"tier":2,"aed":25000},{"tier":3,"gems":20},{"tier":4,"aed":25000},{"tier":5,"gems":50},{"tier":6,"gems":20},{"tier":7,"aed":25000},{"tier":8,"aed":25000},{"tier":9,"gems":20},{"tier":10,"item":"frame:s2:lantern"},{"tier":11,"aed":25000},{"tier":12,"gems":20},{"tier":13,"aed":25000},{"tier":14,"aed":25000},{"tier":15,"gems":50},{"tier":16,"aed":25000},{"tier":17,"aed":25000},{"tier":18,"gems":20},{"tier":19,"aed":25000},{"tier":20,"item":"title:s2:royalty"},{"tier":21,"gems":20},{"tier":22,"aed":25000},{"tier":23,"aed":25000},{"tier":24,"gems":20},{"tier":25,"gems":50},{"tier":26,"aed":25000},{"tier":27,"gems":20},{"tier":28,"aed":25000},{"tier":29,"aed":25000},{"tier":30,"item":"emote:s2:confetti"},{"tier":31,"aed":25000},{"tier":32,"aed":25000},{"tier":33,"gems":20},{"tier":34,"aed":25000},{"tier":35,"gems":50},{"tier":36,"gems":20},{"tier":37,"aed":25000},{"tier":38,"aed":25000},{"tier":39,"gems":20},{"tier":40,"item":"tag:s2:shopper"},{"tier":41,"aed":25000},{"tier":42,"gems":20},{"tier":43,"aed":25000},{"tier":44,"aed":25000},{"tier":45,"gems":50},{"tier":46,"aed":25000},{"tier":47,"aed":25000},{"tier":48,"gems":20},{"tier":49,"aed":25000},{"tier":50,"item":"paint:s2:magenta"},{"tier":51,"gems":20},{"tier":52,"aed":25000},{"tier":53,"aed":25000},{"tier":54,"gems":20},{"tier":55,"gems":50},{"tier":56,"aed":25000},{"tier":57,"gems":20},{"tier":58,"aed":25000},{"tier":59,"aed":25000},{"tier":60,"item":"emote:s2:spin"},{"tier":61,"aed":25000},{"tier":62,"aed":25000},{"tier":63,"gems":20},{"tier":64,"aed":25000},{"tier":65,"gems":50},{"tier":66,"gems":20},{"tier":67,"aed":25000},{"tier":68,"aed":25000},{"tier":69,"gems":20},{"tier":70,"item":"title:s2:legend"},{"tier":71,"aed":25000},{"tier":72,"gems":20},{"tier":73,"aed":25000},{"tier":74,"aed":25000},{"tier":75,"gems":50},{"tier":76,"aed":25000},{"tier":77,"aed":25000},{"tier":78,"gems":20},{"tier":79,"aed":25000},{"tier":80,"item":"tag:s2:gold"},{"tier":81,"gems":20},{"tier":82,"aed":25000},{"tier":83,"aed":25000},{"tier":84,"gems":20},{"tier":85,"gems":50},{"tier":86,"aed":25000},{"tier":87,"gems":20},{"tier":88,"aed":25000},{"tier":89,"aed":25000},{"tier":90,"item":"emote:shop:khaleeji"},{"tier":91,"aed":25000},{"tier":92,"aed":25000},{"tier":93,"gems":20},{"tier":94,"aed":25000},{"tier":95,"gems":50},{"tier":96,"gems":20},{"tier":97,"aed":25000},{"tier":98,"aed":25000},{"tier":99,"gems":20},{"tier":100,"item":"frame:s2:fireworks"}]}},"gifting":{"friendsOnly":true,"noteMax":80},"energy":{"cap":50,"overfillCap":200,"regenMinutes":6,"start":50},"album":{"id":"a1","name":"Dubai Life Album · Season 2","starts":"2026-11-30T00:00:00Z","ends":"2027-02-08T05:00:00Z","packSize":4,"starWeights":{"1":60,"2":25,"3":10,"4":4,"5":1},"goldTradeWindows":[["2026-12-19T05:00:00Z","2026-12-21T19:00:00Z"],["2027-01-23T05:00:00Z","2027-01-25T19:00:00Z"]],"sendsPerDay":10,"packsFrom":{"login":1,"weeklyQuest":1,"cafeOrdersEvery":3,"firstHelpOfDay":1},"setReward":{"gems":15,"aed":20000},"albumReward":{"gems":200,"item":"frame:album:a1"},"sets":[{"id":"landmarks","name":"Landmarks","icon":"🏙️","stickers":[{"id":"landmarks-1","name":"Dubai Fountain","stars":1},{"id":"landmarks-2","name":"Jumeirah Mosque","stars":1},{"id":"landmarks-3","name":"Al Fahidi wind towers","stars":1},{"id":"landmarks-4","name":"Dubai Frame","stars":1},{"id":"landmarks-5","name":"Ain Dubai","stars":2},{"id":"landmarks-6","name":"Atlantis The Palm","stars":2},{"id":"landmarks-7","name":"Museum of the Future","stars":3},{"id":"landmarks-8","name":"Burj Al Arab","stars":4},{"id":"landmarks-9","name":"Burj Khalifa","stars":5}]},{"id":"cars","name":"Cars","icon":"🏎️","stickers":[{"id":"cars-1","name":"Classic 4x4","stars":1},{"id":"cars-2","name":"Convertible","stars":1},{"id":"cars-3","name":"Dune buggy","stars":1},{"id":"cars-4","name":"Luxury SUV","stars":1},{"id":"cars-5","name":"Limousine","stars":2},{"id":"cars-6","name":"Rally car","stars":2},{"id":"cars-7","name":"Electric hypercar","stars":3},{"id":"cars-8","name":"Police supercar","stars":4},{"id":"cars-9","name":"Gold sports car","stars":5}]},{"id":"travel","name":"Travel","icon":"✈️","stickers":[{"id":"travel-1","name":"Boarding pass","stars":1},{"id":"travel-2","name":"Passport stamp","stars":1},{"id":"travel-3","name":"Window seat","stars":1},{"id":"travel-4","name":"Baggage belt","stars":1},{"id":"travel-5","name":"Duty free bag","stars":2},{"id":"travel-6","name":"Control tower","stars":2},{"id":"travel-7","name":"Airport lounge","stars":3},{"id":"travel-8","name":"Jumbo jet","stars":4},{"id":"travel-9","name":"First class suite","stars":5}]},{"id":"souks","name":"Souks","icon":"🧺","stickers":[{"id":"souks-1","name":"Spice Souk","stars":1},{"id":"souks-2","name":"Textile Souk","stars":1},{"id":"souks-3","name":"Lanterns","stars":1},{"id":"souks-4","name":"Saffron","stars":1},{"id":"souks-5","name":"Abra ride","stars":2},{"id":"souks-6","name":"Perfume Souk","stars":2},{"id":"souks-7","name":"Carpet seller","stars":3},{"id":"souks-8","name":"Dhow","stars":4},{"id":"souks-9","name":"Gold Souk","stars":5}]},{"id":"desert","name":"Desert","icon":"🐪","stickers":[{"id":"desert-1","name":"Dunes","stars":1},{"id":"desert-2","name":"Henna","stars":1},{"id":"desert-3","name":"Sandboarding","stars":1},{"id":"desert-4","name":"Desert camp","stars":1},{"id":"desert-5","name":"Camel","stars":2},{"id":"desert-6","name":"Desert rose","stars":2},{"id":"desert-7","name":"Oryx","stars":3},{"id":"desert-8","name":"Stargazing","stars":4},{"id":"desert-9","name":"Falcon","stars":5}]},{"id":"nights","name":"Night life","icon":"🪩","stickers":[{"id":"nights-1","name":"Neon sign","stars":1},{"id":"nights-2","name":"Mocktail","stars":1},{"id":"nights-3","name":"Late-night shawarma","stars":1},{"id":"nights-4","name":"Karaoke","stars":1},{"id":"nights-5","name":"Dance floor","stars":2},{"id":"nights-6","name":"DJ booth","stars":2},{"id":"nights-7","name":"Laser show","stars":3},{"id":"nights-8","name":"VIP table","stars":4},{"id":"nights-9","name":"Rooftop lounge","stars":5}]},{"id":"food","name":"Food","icon":"🍢","stickers":[{"id":"food-1","name":"Karak","stars":1},{"id":"food-2","name":"Dates","stars":1},{"id":"food-3","name":"Manakish","stars":1},{"id":"food-4","name":"Shawarma","stars":1},{"id":"food-5","name":"Luqaimat","stars":2},{"id":"food-6","name":"Biryani","stars":2},{"id":"food-7","name":"Machboos","stars":3},{"id":"food-8","name":"Kunafa","stars":4},{"id":"food-9","name":"Camel milk ice cream","stars":5}]},{"id":"family","name":"Families","icon":"👨‍👩‍👧","stickers":[{"id":"family-1","name":"School run","stars":1},{"id":"family-2","name":"Family picnic","stars":1},{"id":"family-3","name":"Family car","stars":1},{"id":"family-4","name":"Birthday cake","stars":1},{"id":"family-5","name":"Eid gifts","stars":2},{"id":"family-6","name":"Grandma's majlis","stars":2},{"id":"family-7","name":"New baby","stars":3},{"id":"family-8","name":"Twins","stars":4},{"id":"family-9","name":"Wedding","stars":5}]},{"id":"beach","name":"Beach","icon":"🏖️","stickers":[{"id":"beach-1","name":"Seashell","stars":1},{"id":"beach-2","name":"Sandcastle","stars":1},{"id":"beach-3","name":"Paddle board","stars":1},{"id":"beach-4","name":"Lifeguard tower","stars":1},{"id":"beach-5","name":"Kite Beach","stars":2},{"id":"beach-6","name":"Jet ski","stars":2},{"id":"beach-7","name":"Beach club","stars":3},{"id":"beach-8","name":"JBR beach","stars":4},{"id":"beach-9","name":"Sunset","stars":5}]},{"id":"festival","name":"Shopping Festival","icon":"🛍️","stickers":[{"id":"festival-1","name":"Shopping bags","stars":1},{"id":"festival-2","name":"Sale sign","stars":1},{"id":"festival-3","name":"Gift wrap","stars":1},{"id":"festival-4","name":"Sneakers","stars":1},{"id":"festival-5","name":"Perfume","stars":2},{"id":"festival-6","name":"Mall fountain","stars":2},{"id":"festival-7","name":"Festival lights","stars":3},{"id":"festival-8","name":"Designer bag","stars":4},{"id":"festival-9","name":"Gold necklace","stars":5}]},{"id":"sports","name":"Sports","icon":"⚽","stickers":[{"id":"sports-1","name":"Gym","stars":1},{"id":"sports-2","name":"Padel","stars":1},{"id":"sports-3","name":"Football","stars":1},{"id":"sports-4","name":"Cricket","stars":1},{"id":"sports-5","name":"Golf","stars":2},{"id":"sports-6","name":"Marathon","stars":2},{"id":"sports-7","name":"Boxing","stars":3},{"id":"sports-8","name":"Horse racing","stars":4},{"id":"sports-9","name":"Camel racing","stars":5}]},{"id":"abudhabi","name":"Abu Dhabi","icon":"🕌","stickers":[{"id":"abudhabi-1","name":"Corniche","stars":1},{"id":"abudhabi-2","name":"Mangroves","stars":1},{"id":"abudhabi-3","name":"Saadiyat beach","stars":1},{"id":"abudhabi-4","name":"Theme park","stars":1},{"id":"abudhabi-5","name":"Falcon hospital","stars":2},{"id":"abudhabi-6","name":"Yas track","stars":2},{"id":"abudhabi-7","name":"Qasr Al Watan","stars":3},{"id":"abudhabi-8","name":"Louvre dome","stars":4},{"id":"abudhabi-9","name":"Grand Mosque","stars":5}]},{"id":"doha","name":"Doha","icon":"🇶🇦","stickers":[{"id":"doha-1","name":"Corniche walk","stars":1},{"id":"doha-2","name":"Dhow harbour","stars":1},{"id":"doha-3","name":"Katara","stars":1},{"id":"doha-4","name":"Stadium","stars":1},{"id":"doha-5","name":"Desert sea","stars":2},{"id":"doha-6","name":"The Pearl","stars":2},{"id":"doha-7","name":"Doha skyline","stars":3},{"id":"doha-8","name":"Souq Waqif","stars":4},{"id":"doha-9","name":"Museum of Islamic Art","stars":5}]},{"id":"homes","name":"Homes","icon":"🏡","stickers":[{"id":"homes-1","name":"House keys","stars":1},{"id":"homes-2","name":"Studio flat","stars":1},{"id":"homes-3","name":"Balcony view","stars":1},{"id":"homes-4","name":"Majlis","stars":1},{"id":"homes-5","name":"Smart home","stars":2},{"id":"homes-6","name":"Pool","stars":2},{"id":"homes-7","name":"Villa","stars":3},{"id":"homes-8","name":"Penthouse","stars":4},{"id":"homes-9","name":"Mansion","stars":5}]},{"id":"careers","name":"Careers","icon":"💼","stickers":[{"id":"careers-1","name":"Barista","stars":1},{"id":"careers-2","name":"Office tower","stars":1},{"id":"careers-3","name":"Chef","stars":1},{"id":"careers-4","name":"Real estate agent","stars":1},{"id":"careers-5","name":"Doctor","stars":2},{"id":"careers-6","name":"Lawyer","stars":2},{"id":"careers-7","name":"Tech startup","stars":3},{"id":"careers-8","name":"Pilot","stars":4},{"id":"careers-9","name":"Influencer","stars":5}]},{"id":"learning","name":"Learning","icon":"🎓","stickers":[{"id":"learning-1","name":"Book","stars":1},{"id":"learning-2","name":"Library","stars":1},{"id":"learning-3","name":"Arabic lesson","stars":1},{"id":"learning-4","name":"Coding class","stars":1},{"id":"learning-5","name":"Science lab","stars":2},{"id":"learning-6","name":"Driving licence","stars":2},{"id":"learning-7","name":"Diploma","stars":3},{"id":"learning-8","name":"Graduation cap","stars":4},{"id":"learning-9","name":"Scholarship","stars":5}]},{"id":"love","name":"Love","icon":"💞","stickers":[{"id":"love-1","name":"Roses","stars":1},{"id":"love-2","name":"Love letter","stars":1},{"id":"love-3","name":"First date","stars":1},{"id":"love-4","name":"Dinner for two","stars":1},{"id":"love-5","name":"Dance","stars":2},{"id":"love-6","name":"Engagement party","stars":2},{"id":"love-7","name":"Proposal ring","stars":3},{"id":"love-8","name":"Honeymoon","stars":4},{"id":"love-9","name":"Anniversary","stars":5}]},{"id":"money","name":"Money","icon":"💰","stickers":[{"id":"money-1","name":"Wallet","stars":1},{"id":"money-2","name":"Bank card","stars":1},{"id":"money-3","name":"Savings jar","stars":1},{"id":"money-4","name":"Payday","stars":1},{"id":"money-5","name":"Piggy bank","stars":2},{"id":"money-6","name":"Stock chart","stars":2},{"id":"money-7","name":"Cash drop","stars":3},{"id":"money-8","name":"Gold bar","stars":4},{"id":"money-9","name":"Diamond","stars":5}]},{"id":"seasons","name":"Seasons","icon":"🌙","stickers":[{"id":"seasons-1","name":"Fog morning","stars":1},{"id":"seasons-2","name":"Rain day","stars":1},{"id":"seasons-3","name":"Winter breeze","stars":1},{"id":"seasons-4","name":"Summer heat","stars":1},{"id":"seasons-5","name":"Diwali lights","stars":2},{"id":"seasons-6","name":"Ramadan lantern","stars":2},{"id":"seasons-7","name":"Eid moon","stars":3},{"id":"seasons-8","name":"National Day flag","stars":4},{"id":"seasons-9","name":"New Year fireworks","stars":5}]},{"id":"legends","name":"Legends","icon":"👑","stickers":[{"id":"legends-1","name":"City star","stars":1},{"id":"legends-2","name":"Party legend","stars":1},{"id":"legends-3","name":"Big giver","stars":1},{"id":"legends-4","name":"Marathon medal","stars":1},{"id":"legends-5","name":"Champion belt","stars":2},{"id":"legends-6","name":"Richest trophy","stars":2},{"id":"legends-7","name":"Top user crown","stars":3},{"id":"legends-8","name":"Golden visa","stars":4},{"id":"legends-9","name":"Dubai Life legend","stars":5}]}]},"help":{"energyPerHelp":5,"helpsPerRequest":3,"requestEveryHours":8,"helperGems":2,"helperDailyCap":5},"crash":{"pctOfCash":2,"maxAed":20000,"perTargetPerDay":1,"receivedPerDay":3,"shieldCap":3,"shieldEveryHours":24,"friendsOnly":true},"cafe":{"board":{"cols":7,"rows":9},"chains":{"drinks":{"name":"Drinks","generator":"Tea kettle","items":["Tea leaves","Cup of tea","Karak","Saffron karak","Karak flask","Karak tray","Tea set","Golden tea service"],"icons":["🌿","🍵","☕","🧡","🫖","🍶","🫖✨","🏆"]},"bakery":{"name":"Bakery","generator":"Oven","items":["Flour","Dough","Khubz","Manakish","Cheese manakish","Zaatar platter","Bakery basket","Festival bread tower"],"icons":["🌾","🥣","🫓","🍕","🧀","🍽️","🧺","🗼"]},"sweets":{"name":"Sweets","generator":"Sweet stand","items":["Dates","Date pair","Luqaimat","Kunafa slice","Kunafa tray","Baklava box","Sweets platter","Royal sweets tower"],"icons":["🌴","🟤","🍩","🍰","🥮","🎁","🍬","👑"]}},"generatorCharges":12,"rechargeMinutes":30,"skipGemsPer10Min":1,"freeSlots":6,"maxSlots":12,"slotGems":30,"orderAedPerTap":800,"orderStarsByLevel":[1,1,1,1,2,2,3,3],"energyCheckPct":80,"piggy":{"gemsPerOrder":2,"cap":300,"priceAed":9.99,"minToBreak":60},"bubble":{"gemsPerLevel":5,"fromLevel":4},"scenes":[1,1,1,1,2,1,1,2,2,3,1,1,2,1,2,2,2,2,3,3],"renovation":[{"id":"floor","name":"Floor","cost":2,"options":["Sandstone tiles","Marble","Patterned mosaic"]},{"id":"counter","name":"Counter","cost":2,"options":["Wooden counter","Brass counter","Turquoise tiles"]},{"id":"lights","name":"Lights","cost":3,"options":["Lanterns","Neon sign","Crystal chandelier"]},{"id":"seating","name":"Seating","cost":3,"options":["Floor cushions","Cafe stools","Velvet sofas"]},{"id":"sign","name":"Sign","cost":3,"options":["Hand-painted sign","Gold letters","Neon script"]},{"id":"plants","name":"Plants","cost":2,"options":["Date palms","Jasmine","Desert succulents"]},{"id":"terrace","name":"Terrace","cost":4,"options":["Creek view deck","Rooftop terrace","Garden courtyard"]}]},"vip":{"monthlyGems":300,"storeDiscountPct":10},"crews":{"maxMembers":30,"nameMax":24,"createAed":100000,"chatMax":300,"badges":["🦅","🐪","🌴","🏙️","💎","🔥","⚡","👑","🌙","⭐","🏎️","🛥️"],"warPrizes":[100,60,40],"build":{"names":["Beach club","Desert camp","Rooftop lounge","Dhow restaurant"],"milestones":[{"energy":100,"gems":10},{"energy":300,"gems":20},{"energy":600,"gems":30},{"energy":1000,"gems":50}]}},"tournaments":[{"id":"t20261205","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-05T05:00:00Z","ends":"2026-12-06T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261212","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2026-12-12T05:00:00Z","ends":"2026-12-13T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261219","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2026-12-19T05:00:00Z","ends":"2026-12-20T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20261226","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-26T05:00:00Z","ends":"2026-12-27T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270102","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-02T05:00:00Z","ends":"2027-01-03T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270109","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-09T05:00:00Z","ends":"2027-01-10T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270116","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-01-16T05:00:00Z","ends":"2027-01-17T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270123","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-23T05:00:00Z","ends":"2027-01-24T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270130","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-30T05:00:00Z","ends":"2027-01-31T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]},{"id":"t20270206","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-02-06T05:00:00Z","ends":"2027-02-07T05:00:00Z","bracket":50,"prizes":[100,60,40,15,15,15,15,15,15,15]}],"boosts":[{"id":"cafe-evening","label":"Double café rewards","kind":"cafe","x":2,"days":[1,3,5],"hourGst":20,"minutes":30}],"liveEvents":[{"id":"nd-2026","name":"National Day air show","fx":"🇦🇪","starts":"2026-12-02T14:00:00Z","ends":"2026-12-02T17:00:00Z","gems":25,"item":"badge:live:nd-2026"},{"id":"ny-2027","name":"New Year fireworks","fx":"🎆","starts":"2026-12-31T19:30:00Z","ends":"2026-12-31T21:30:00Z","gems":50,"item":"badge:live:ny-2027"}]}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
