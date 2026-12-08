-- Retention you can measure (the retention review, 2026-12-08: "record these before you change anything, then
-- compare 2 weeks after each change"). Three things the database didn't keep:
--  * active_days: each player's Dubai days with any activity, recorded by ping_online (the app's "I'm here" ping
--    every minute or so) and backfilled from the money ledger, daily logins and game results;
--  * online_peaks: the most real signed-in players online at once, each Dubai day;
--  * admin_retention(): per signup day, how many signed up, moved in, worked a first shift, got a job, and came
--    back on Day 2 (D1) and Day 8 (D7); plus visits, sign-ups and the peak, day by day. Admins aren't counted.

create table if not exists public.active_days (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  primary key (user_id, day)
);
create index if not exists active_days_day on public.active_days (day);
alter table public.active_days enable row level security;
-- Only through the functions below.

create table if not exists public.online_peaks (
  day date primary key,
  peak int not null default 0,
  at timestamptz not null default now()
);
alter table public.online_peaks enable row level security;

-- Backfill: every day a player moved money, claimed a login or finished a game, and the day they joined.
insert into public.active_days (user_id, day)
select distinct x.user_id, public.dubai_day(x.at) from (
  select user_id, created_at as at from public.coin_ledger
  union all select user_id, created_at from public.login_days
  union all select user_id, created_at from public.game_results
  union all select id, created_at from public.profiles
  union all select id, last_seen from public.profiles where last_seen is not null
) x
where x.user_id is not null and exists (select 1 from public.profiles p where p.id = x.user_id)
on conflict do nothing;

create or replace function public.ping_online(p_place text default null, p_preset text default null, p_venue text default null) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); who text; n int; today date := public.dubai_day();
begin
  if me is null then return; end if;
  select username into who from profiles where id = me;
  if who is null then return; end if;
  insert into online_now (user_id, username, place_id, preset, venue_path, seen_at)
    values (me, who, left(p_place, 80), left(p_preset, 80), left(p_venue, 200), now())
    on conflict (user_id) do update set username = excluded.username, place_id = excluded.place_id, preset = excluded.preset,
      venue_path = excluded.venue_path, seen_at = now();
  update profiles set last_seen = now() where id = me and (last_seen is null or last_seen < now() - interval '10 minutes');
  -- Retention: today counts as an active day; and the day's peak of real players online at once.
  insert into active_days (user_id, day) values (me, today) on conflict do nothing;
  select count(*) into n from online_now o where o.seen_at > now() - interval '2 minutes' and not exists (select 1 from admins a where a.user_id = o.user_id);
  insert into online_peaks (day, peak, at) values (today, n, now())
    on conflict (day) do update set peak = excluded.peak, at = excluded.at where online_peaks.peak < excluded.peak;
end $$;
revoke execute on function public.ping_online(text, text, text) from public, anon;
grant execute on function public.ping_online(text, text, text) to authenticated;

/** For the back office: the last p_days of sign-ups and how many came back. Admins only. */
create or replace function public.admin_retention(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since date := public.dubai_day() - greatest(1, least(p_days, 120));
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return jsonb_build_object(
    'today', public.dubai_day(),
    'cohorts', coalesce((
      select jsonb_agg(c order by c ->> 'day' desc) from (
        select jsonb_build_object(
          'day', d.day,
          'accounts', count(*),
          'movedIn', count(*) filter (where p.citizen is not null and p.citizen <> '{}'::jsonb),
          'firstShift', count(*) filter (where exists (select 1 from cafe_shifts s where s.user_id = p.id and s.ended_at is not null)
                                          or exists (select 1 from level_runs r where r.user_id = p.id and r.game in ('kfc', 'mcd') and r.ended_at is not null)),
          'job', count(*) filter (where exists (select 1 from venture_staff v where v.user_id = p.id)),
          'd1', count(*) filter (where exists (select 1 from active_days a where a.user_id = p.id and a.day = d.day + 1)),
          'd1Due', d.day + 1 < public.dubai_day(),
          'd7', count(*) filter (where exists (select 1 from active_days a where a.user_id = p.id and a.day = d.day + 7)),
          'd7Due', d.day + 7 < public.dubai_day()
        ) as c
        from profiles p
        cross join lateral (select public.dubai_day(p.created_at) as day) d
        where d.day >= since and not exists (select 1 from admins a where a.user_id = p.id)
        group by d.day
      ) x
    ), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object(
        'day', g.day,
        'visits', coalesce((select s.visits from site_stats s where s.day = g.day), 0),
        'signups', (select count(*) from profiles p where public.dubai_day(p.created_at) = g.day and not exists (select 1 from admins a where a.user_id = p.id)),
        'active', (select count(*) from active_days a where a.day = g.day and not exists (select 1 from admins x where x.user_id = a.user_id)),
        'peak', coalesce((select o.peak from online_peaks o where o.day = g.day), 0)
      ) order by g.day desc)
      from generate_series(since, public.dubai_day(), interval '1 day') as g0(d)
      cross join lateral (select g0.d::date as day) g
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.admin_retention(int) from public, anon;
grant execute on function public.admin_retention(int) to authenticated;
