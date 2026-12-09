-- Residents and tourists (owner, 2026-12-09): "In Dubai there are two people: residents and tourists."
-- 1. A Standard room beside the luxury suites (AED 200 a night before price_x(), so AED 600 in Dubai): what a
--    tourist checks into from onboarding ("I'll check into a hotel"). Lower floors than the suites.
-- 2. Tourist goals beside the resident ones: check into your hotel, a shopping spree, a party at BLU, a yacht party,
--    the sights (the top of the Burj, dune bashing), a beach and water park day, and friends (shared with residents).
--    set_goals takes either set: the resident one as before (a home then a job first, a license before a car), or
--    the tourist one (your hotel first). Switching later is allowed; claimed goals stay claimed.
-- 3. A tourist's visit: 30 days from setting tourist goals. Near the end (5 days or less) or after it, extend it by
--    30 days for a fee (AED 500 before price_x()) plus AED 50 for each day overstayed (visas.json overstayFinePerDay),
--    or become a resident (set resident goals: the visit ends).
-- 4. Daily missions for a tourist: games, friends and messages; never "apply for a job". A resident who works the
--    first job's food shifts counts as working (their mission is a shift, not "apply"), and a food shift or any game
--    counts for the shift and game missions and the "Play a game" goal step.
-- Goals mirror src/data/life/goals.json, the room src/data/hotels/suites.json, the visit src/data/life/visas.json
-- (scripts/check-life-config.mjs).

-- ---------------------------------------------------------------- 1. the Standard room

create or replace function public.hotel_suite_rule(p_suite text) returns bigint
language sql immutable as $$
  select case p_suite
    when 'standard' then 200
    when 'deluxe' then 25000
    when 'royal' then 60000
    when 'presidential' then 150000
  end::bigint
$$;

create or replace function public.book_hotel(p_place text, p_hotel text, p_suite text, p_nights integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); per bigint := hotel_suite_rule(p_suite) * public.price_x(); sid bigint; floor_no int; room text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if per is null then raise exception 'bad_suite'; end if;
  if p_nights not in (1, 2, 3, 7) then raise exception 'bad_nights'; end if;
  if p_place !~ '^[a-z0-9-]{2,60}$' then raise exception 'bad_hotel'; end if;
  if exists (select 1 from hotel_stays where user_id = me and status in ('booked', 'checked_in') and check_out_by > now()) then raise exception 'already_staying'; end if;
  -- A room number to match the room: the higher the suite, the higher the floor.
  floor_no := case p_suite when 'presidential' then 60 + floor(random() * 10)::int when 'royal' then 40 + floor(random() * 15)::int
    when 'standard' then 4 + floor(random() * 14)::int else 20 + floor(random() * 15)::int end;
  room := floor_no || lpad((1 + floor(random() * 12))::int::text, 2, '0');
  insert into hotel_stays (user_id, place_id, hotel_name, suite, nights, per_night, total, room, check_out_by)
    values (me, p_place, left(coalesce(p_hotel, p_place), 80), p_suite, p_nights, per, per * p_nights, room, now() + make_interval(days => p_nights))
    returning id into sid;
  perform coin_move(me, -(per * p_nights), 'spend', 'Hotel: ' || p_suite || case when p_suite = 'standard' then ' room' else ' suite' end || ' at ' || left(coalesce(p_hotel, p_place), 60) || ', ' || p_nights || ' night' || case when p_nights = 1 then '' else 's' end, 'hotel:' || sid);
  return sid;
end $function$;

-- ---------------------------------------------------------------- 2. goals: residents and tourists

/** The step checks each goal needs, in order. */
create or replace function public.goal_steps(p_goal text) returns text[]
language sql immutable as $$
  select case p_goal
    when 'home' then array['home']
    when 'job' then array['blueprint', 'job', 'shift']
    when 'school' then array['course', 'lesson', 'graduated', 'betterJob']
    when 'license' then array['eye', 'theory', 'yard', 'licence']
    when 'car' then array['car', 'drove']
    when 'friends' then array['friend', 'friends3', 'game']
    when 'save' then array['blueprint', 'saved']
    when 'invest' then array['invested']
    when 'love' then array['engaged', 'married']
    when 'stay' then array['booked', 'checkedIn']
    when 'shop' then array['shopped', 'spree']
    when 'party' then array['blu', 'friend']
    when 'yacht' then array['yacht']
    when 'sights' then array['burjTop', 'dunes']
    when 'beach' then array['beachDay', 'waterpark'] end
$$;

/** {AED, XP} for each goal, and the league pillar its XP goes to. */
create or replace function public.goal_reward(p_goal text) returns int[]
language sql immutable as $$
  select case p_goal
    when 'home' then array[200, 50]
    when 'job' then array[500, 100]
    when 'school' then array[1500, 150]
    when 'license' then array[750, 100]
    when 'car' then array[500, 100]
    when 'friends' then array[300, 100]
    when 'save' then array[1000, 150]
    when 'invest' then array[2000, 200]
    when 'love' then array[1000, 150]
    when 'stay' then array[200, 50]
    when 'shop' then array[500, 100]
    when 'party' then array[300, 100]
    when 'yacht' then array[500, 100]
    when 'sights' then array[1000, 150]
    when 'beach' then array[300, 100] end
$$;
create or replace function public.goal_pillar(p_goal text) returns text
language sql immutable as $$
  select case p_goal when 'school' then 'learning' when 'license' then 'learning' when 'sights' then 'learning'
    when 'home' then 'wellbeing' when 'friends' then 'wellbeing' when 'love' then 'wellbeing'
    when 'stay' then 'wellbeing' when 'shop' then 'wellbeing' when 'party' then 'wellbeing' when 'yacht' then 'wellbeing' when 'beach' then 'wellbeing'
    else 'career' end
$$;

/** The savings target (unchanged): three months of your budget, or AED 15,000 before you've planned one. */
create or replace function public.goal_save_target(p_user uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select 3 * public.blueprint_monthly(p_user, blueprint) from life_state where user_id = p_user and blueprint is not null), 15000)::bigint
$$;

/** Everything a goal step can check, for the signed-in player: the resident checks as before, and the tourist ones. */
create or replace function public.goal_checks() returns jsonb
language sql stable security definer set search_path = public as $$
  with me as (select auth.uid() as id),
  bought as (
    -- Things to wear bought with money (the wardrobe's free pieces don't count).
    select count(*) as n from profiles p, jsonb_array_elements(case when jsonb_typeof(p.citizen -> 'inventory') = 'array' then p.citizen -> 'inventory' else '[]'::jsonb end) e
    where p.id = auth.uid() and coalesce(e ->> 'wearable', 'false') not in ('false', '') and coalesce(e ->> 'price', '0') ~ '^[0-9.]+$' and (e ->> 'price')::numeric > 0
  )
  select public.goal_checks_base() || jsonb_build_object(
    'saved', (select balance from profiles where id = me.id) + coalesce((select amount from player_savings where user_id = me.id), 0) >= public.goal_save_target(me.id),
    'savings', coalesce((select amount from player_savings where user_id = me.id), 0),
    'home', public.has_home(me.id) or exists (select 1 from life_state where user_id = me.id and blueprint ->> 'housing' is not null),
    'booked', exists (select 1 from hotel_stays where user_id = me.id),
    'checkedIn', exists (select 1 from hotel_stays where user_id = me.id and checked_in_at is not null),
    'shopped', (select n from bought) >= 1,
    'spree', (select n from bought) >= 3,
    'blu', exists (select 1 from fun_log where user_id = me.id and kind = 'club' and place = 'blu-dubai'),
    'yacht', exists (select 1 from fun_log where user_id = me.id and venue ilike '%yacht%'),
    'burjTop', exists (select 1 from fun_log where user_id = me.id and kind = 'attraction' and place = 'burj-khalifa'),
    'dunes', exists (select 1 from level_runs where user_id = me.id and game = 'dune' and ended_at is not null),
    'beachDay', exists (select 1 from fun_log where user_id = me.id and kind = 'beach'),
    'waterpark', exists (select 1 from fun_log where user_id = me.id and kind = 'waterpark'),
    -- "Play a game": any game, not only the multiplayer ones (the level games, the café and kitchens, the Burj).
    'game', exists (select 1 from game_results where user_id = me.id)
         or exists (select 1 from level_runs where user_id = me.id and ended_at is not null)
         or exists (select 1 from cafe_shifts where user_id = me.id and ended_at is not null)
         or exists (select 1 from landmark_runs where user_id = me.id and ended_at is not null)
  ) from me
$$;
grant execute on function public.goal_checks() to authenticated;

-- ---------------------------------------------------------------- 3. a tourist's visit

create table if not exists public.tourist_visits (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  started_at timestamptz not null default now(),
  until timestamptz not null,
  extensions int not null default 0
);
alter table public.tourist_visits enable row level security;
drop policy if exists "see own visit" on public.tourist_visits;
create policy "see own visit" on public.tourist_visits for select using (user_id = auth.uid());

/** {days, fee, finePerDay, opensDaysBefore}: a visit's length, the extension fee (before price_x()) and the overstay fine. */
create or replace function public.visit_rule() returns jsonb
language sql immutable as $$ select '{"days":30,"fee":500,"finePerDay":50,"opensDaysBefore":5}'::jsonb $$;

/** Your visit (null for residents): when it ends, days left (negative once overstayed), and what extending costs now. */
create or replace function public.visit_status() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when v.user_id is null then null else jsonb_build_object(
    'startedAt', v.started_at,
    'until', v.until,
    'extensions', v.extensions,
    'daysLeft', ceil(extract(epoch from (v.until - now())) / 86400)::int,
    'canExtend', v.until - now() <= make_interval(days => (public.visit_rule() ->> 'opensDaysBefore')::int),
    'fee', (public.visit_rule() ->> 'fee')::int * public.price_x()
      + greatest(0, floor(extract(epoch from (now() - v.until)) / 86400))::int * (public.visit_rule() ->> 'finePerDay')::int
  ) end
  from (select auth.uid() as id) me left join tourist_visits v on v.user_id = me.id
$$;
grant execute on function public.visit_status() to authenticated;

/** Extend your visit by 30 days (from today if it's already over): the fee plus any overstay fine. */
create or replace function public.extend_visit() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); v tourist_visits; r jsonb := public.visit_rule(); over int; cost bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into v from tourist_visits where user_id = me for update;
  if v.user_id is null then raise exception 'not_a_tourist'; end if;
  if v.until - now() > make_interval(days => (r ->> 'opensDaysBefore')::int) then raise exception 'too_early'; end if;
  over := greatest(0, floor(extract(epoch from (now() - v.until)) / 86400))::int;
  cost := (r ->> 'fee')::int * public.price_x() + over * (r ->> 'finePerDay')::int;
  perform coin_move(me, -cost, 'spend', 'Visit visa extended 30 days' || case when over > 0 then ' (' || over || ' days overstayed)' else '' end, 'visit:' || me || ':' || (v.extensions + 1));
  update tourist_visits set until = greatest(until, now()) + make_interval(days => (r ->> 'days')::int), extensions = extensions + 1 where user_id = me;
  return public.visit_status();
end $$;
grant execute on function public.extend_visit() to authenticated;

/** Set (or change) your goals: the resident set (every goal once, a home then a job first, a license before a car)
    or the tourist set (every one once, your hotel first). Choosing tourist starts your 30-day visit; choosing
    resident ends it. */
create or replace function public.set_goals(p_order text[]) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); all_goals text[] := array['home', 'job', 'school', 'license', 'car', 'friends', 'save', 'invest', 'love'];
        tourist_goals text[] := array['stay', 'shop', 'party', 'yacht', 'sights', 'beach', 'friends'];
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_order[1] = 'stay' then
    if array_length(p_order, 1) is distinct from array_length(tourist_goals, 1)
       or not (p_order @> tourist_goals and tourist_goals @> p_order) then raise exception 'bad_goals'; end if;
    insert into tourist_visits (user_id, until) values (me, now() + make_interval(days => (public.visit_rule() ->> 'days')::int))
      on conflict (user_id) do nothing;
  else
    if array_length(p_order, 1) is distinct from array_length(all_goals, 1)
       or not (p_order @> all_goals and all_goals @> p_order) then raise exception 'bad_goals'; end if;
    if p_order[1] <> 'home' or p_order[2] <> 'job' then raise exception 'bad_order'; end if;
    if array_position(p_order, 'car') < array_position(p_order, 'license') then raise exception 'bad_order'; end if;
    delete from tourist_visits where user_id = me;
  end if;
  insert into player_goals (user_id, goal_order) values (me, p_order)
    on conflict (user_id) do update set goal_order = excluded.goal_order, updated_at = now();
  -- Setting your plan the first time: 50 XP.
  perform public.add_points(me, 'career', 50, 'goal:plan:' || me);
end $$;
grant execute on function public.set_goals(text[]) to authenticated;

-- ---------------------------------------------------------------- 4. a tourist's daily missions

create or replace function public.mission_picks(p_user uuid, d integer)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare cur text; working boolean; has_car boolean; dating boolean; m1 text; m2 text; m3 text; social text[] := array['game', 'message', 'friend']; i int;
begin
  -- A tourist is here for fun: games, friends and messages, in turn (never "apply for a job").
  if exists (select 1 from player_goals where user_id = p_user and goal_order[1] = 'stay') then
    i := d % 3;
    return array[social[(i % 3) + 1], social[((i + 1) % 3) + 1], social[((i + 2) % 3) + 1]];
  end if;
  select g into cur from player_goals p, unnest(p.goal_order) with ordinality as o(g, n)
    where p.user_id = p_user and not exists (select 1 from goal_claims c where c.user_id = p_user and c.goal_id = o.g) order by o.n limit 1;
  -- Working: a job on the board, or the first job's food shifts (Karak House, KFC, McDonald's).
  working := exists (select 1 from venture_staff where user_id = p_user)
          or exists (select 1 from cafe_shifts where user_id = p_user and ended_at is not null)
          or exists (select 1 from level_runs where user_id = p_user and game in ('kfc', 'mcd') and ended_at is not null);
  has_car := public.has_licence(p_user) and (exists (select 1 from owned_cars where user_id = p_user and coalesce(impounded_until < now(), true))
             or exists (select 1 from car_rentals where user_id = p_user and returned_at is null and ends_at > now()));
  dating := exists (select 1 from relationships where p_user in (man_id, woman_id) and status in ('dating', 'engaged', 'married'));
  m1 := case coalesce(cur, 'job')
    when 'school' then 'lesson'
    when 'license' then 'driving'
    when 'car' then case when has_car then 'drive' else 'driving' end
    when 'friends' then 'friend'
    when 'love' then case when dating then 'date' else 'message' end
    else case when working then 'shift' else 'apply' end end;
  m2 := case when working then 'shift' else 'apply' end;
  if m2 = m1 then m2 := 'lesson'; end if;
  if m2 = m1 then m2 := 'shift'; end if;
  i := d % 3;
  for k in 0..2 loop
    m3 := social[((i + k) % 3) + 1];
    exit when m3 <> m1 and m3 <> m2;
  end loop;
  return array[m1, m2, m3];
end $function$;

/** Whether a daily mission is done on game day d: as before, and a food shift counts as a shift, any game as a game. */
create or replace function public.mission_done(p_user uuid, p_mission text, d integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case p_mission
    when 'shift' then exists (select 1 from venture_staff where user_id = p_user and last_shift_day = d)
                   or exists (select 1 from cafe_shifts where user_id = p_user and ended_at is not null and public.life_day(ended_at) = d)
                   or exists (select 1 from level_runs where user_id = p_user and game in ('kfc', 'mcd') and ended_at is not null and public.life_day(ended_at) = d)
    when 'apply' then exists (select 1 from job_applications where user_id = p_user and public.life_day(created_at) = d)
                   or exists (select 1 from venture_staff where user_id = p_user and public.life_day(hired_at) = d)
    when 'lesson' then exists (select 1 from score_events where user_id = p_user and source like 'lesson:%' and public.life_day(created_at) = d)
    when 'driving' then exists (select 1 from score_events where user_id = p_user and source like 'driving-theory:%' and public.life_day(created_at) = d)
                     or exists (select 1 from driving_progress where user_id = p_user and d in (public.life_day(eye_passed_at), public.life_day(theory_passed_at), public.life_day(yard_passed_at), public.life_day(issued_at)))
    when 'drive' then exists (select 1 from car_parkings where user_id = p_user and public.life_day(parked_at) = d)
    when 'friend' then exists (select 1 from friendships where p_user in (user_id, friend_id) and public.life_day(created_at) = d)
    when 'message' then exists (select 1 from messages where from_id = p_user and public.life_day(created_at) = d)
    when 'game' then exists (select 1 from game_results where user_id = p_user and public.life_day(created_at) = d)
                  or exists (select 1 from level_runs where user_id = p_user and ended_at is not null and public.life_day(ended_at) = d)
                  or exists (select 1 from cafe_shifts where user_id = p_user and ended_at is not null and public.life_day(ended_at) = d)
                  or exists (select 1 from landmark_runs where user_id = p_user and ended_at is not null and public.life_day(ended_at) = d)
    when 'date' then exists (select 1 from love_dates_counted c join relationships r on r.id = c.relationship_id where p_user in (r.man_id, r.woman_id) and c.day = d)
    else false end
$function$;
