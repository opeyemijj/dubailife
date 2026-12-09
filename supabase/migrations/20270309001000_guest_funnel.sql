-- The guest funnel (owner, 2026-12-09: "will people just play for free and leave?"). Logged-out players get one free
-- shift (/first-job); this counts, day by day (Dubai time), how many guests started a shift and finished it, and
-- how many accounts then collected one (claim_first_shift's citizen.firstShift). Anonymous counts only, like
-- site_stats: no device or person is stored. Each device sends a step at most once (lib/firstDay).

create table if not exists public.guest_funnel (
  day date not null default public.dubai_day(),
  step text not null check (step in ('started', 'finished')),
  n int not null default 0,
  primary key (day, step)
);
alter table public.guest_funnel enable row level security;

create or replace function public.track_guest_step(p_step text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_step not in ('started', 'finished') then return; end if;
  insert into guest_funnel (day, step, n) values (dubai_day(), p_step, 1)
  on conflict (day, step) do update set n = guest_funnel.n + 1;
end $$;
revoke all on function track_guest_step(text) from public;
grant execute on function track_guest_step(text) to anon, authenticated;

/** For the back office: per day, guests who started and finished a shift, and accounts that collected one. */
create or replace function public.admin_guest_funnel(p_days int default 30) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare since date := dubai_day() - greatest(1, least(p_days, 120));
begin
  if not is_admin() then raise exception 'not_admin'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'day', g.day,
      'started', coalesce((select f.n from guest_funnel f where f.day = g.day and f.step = 'started'), 0),
      'finished', coalesce((select f.n from guest_funnel f where f.day = g.day and f.step = 'finished'), 0),
      'claimed', (select count(*) from profiles p
                  where p.citizen ? 'firstShift' and dubai_day((p.citizen -> 'firstShift' ->> 'at')::timestamptz) = g.day
                    and not exists (select 1 from admins a where a.user_id = p.id))
    ) order by g.day desc)
    from generate_series(since, dubai_day(), interval '1 day') as g0(d)
    cross join lateral (select g0.d::date as day) g
  ), '[]'::jsonb);
end $$;
revoke all on function admin_guest_funnel(int) from public, anon;
grant execute on function admin_guest_funnel(int) to authenticated;

-- Kept 800 days, like site visits.
create or replace function public.purge_guest_funnel() returns void
language sql security definer set search_path = public as $$
  delete from guest_funnel where day < dubai_day() - 800;
$$;
select cron.unschedule('purge-guest-funnel') where exists (select 1 from cron.job where jobname = 'purge-guest-funnel');
select cron.schedule('purge-guest-funnel', '40 3 * * *', 'select public.purge_guest_funnel()');
