-- Who installs the app, and where people drop off (back office /admin/installs):
--   * player_devices: for each player, the phone or computer and browser they last played on, whether that was the
--     installed app, and whether they've ever played in it. The app tells it once a visit (note_device).
--   * inapp_visits: visitors who opened the game inside TikTok, Instagram, Facebook… (where it can't be installed):
--     how many saw "Open in your browser", tapped it, or carried on there. Counted per day, app and phone; no
--     names (most aren't signed up yet).
-- Players who already claimed the install bonus count as having installed.

create table if not exists public.player_devices (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  platform text not null,
  browser text not null,
  in_app text,
  standalone boolean not null default false,
  installed_ever boolean not null default false,
  sessions int not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
alter table public.player_devices enable row level security;
drop policy if exists "admins read player devices" on public.player_devices;
create policy "admins read player devices" on public.player_devices for select using (public.is_admin());

create table if not exists public.inapp_visits (
  day date not null,
  app text not null,
  platform text not null,
  shown int not null default 0,
  escaped int not null default 0,
  stayed int not null default 0,
  primary key (day, app, platform)
);
alter table public.inapp_visits enable row level security;
drop policy if exists "admins read inapp visits" on public.inapp_visits;
create policy "admins read inapp visits" on public.inapp_visits for select using (public.is_admin());

/** Once a visit, signed in: this device, this browser, and whether it's the installed app. */
create or replace function public.note_device(p_platform text, p_browser text, p_app text, p_standalone boolean) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null or not exists (select 1 from profiles where id = me) then return; end if;
  if p_platform not in ('ios', 'android', 'desktop', 'other') then p_platform := 'other'; end if;
  if p_browser not in ('safari', 'chrome', 'samsung', 'edge', 'firefox', 'inapp', 'other') then p_browser := 'other'; end if;
  if p_app is not null and p_app not in ('tiktok', 'instagram', 'facebook', 'snapchat', 'messenger', 'linkedin', 'line', 'other') then p_app := 'other'; end if;
  insert into player_devices (user_id, platform, browser, in_app, standalone, installed_ever)
  values (me, p_platform, p_browser, p_app, coalesce(p_standalone, false), coalesce(p_standalone, false))
  on conflict (user_id) do update set platform = excluded.platform, browser = excluded.browser, in_app = excluded.in_app,
    standalone = excluded.standalone, installed_ever = player_devices.installed_ever or excluded.standalone,
    sessions = player_devices.sessions + 1, last_at = now();
end $$;
revoke all on function public.note_device(text, text, text, boolean) from public, anon;
grant execute on function public.note_device(text, text, text, boolean) to authenticated;

/** "Open in your browser" (signed in or not): shown, tapped the button, or carried on in the app's browser. */
create or replace function public.note_inapp(p_app text, p_platform text, p_action text) returns void
language plpgsql security definer set search_path = public as $$
declare d date := (now() at time zone 'Asia/Dubai')::date;
begin
  if p_app not in ('tiktok', 'instagram', 'facebook', 'snapchat', 'messenger', 'linkedin', 'line', 'other') then return; end if;
  if p_platform not in ('ios', 'android', 'other') then p_platform := 'other'; end if;
  if p_action not in ('shown', 'escaped', 'stayed') then return; end if;
  insert into inapp_visits (day, app, platform, shown, escaped, stayed)
  values (d, p_app, p_platform, (p_action = 'shown')::int, (p_action = 'escaped')::int, (p_action = 'stayed')::int)
  on conflict (day, app, platform) do update set
    shown = inapp_visits.shown + (p_action = 'shown')::int,
    escaped = inapp_visits.escaped + (p_action = 'escaped')::int,
    stayed = inapp_visits.stayed + (p_action = 'stayed')::int;
end $$;
revoke all on function public.note_inapp(text, text, text) from public;
grant execute on function public.note_inapp(text, text, text) to anon, authenticated;

/** The back office report: installs overall and by phone, last 30 days of in-app browser visits. */
create or replace function public.admin_install_report() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin(null);
  return jsonb_build_object(
    'players', (select count(*) from profiles),
    -- Installed: played in the installed app at least once, or claimed the install bonus.
    'installed', (select count(*) from profiles p where exists (select 1 from player_devices d where d.user_id = p.id and d.installed_ever)
      or exists (select 1 from app_bonuses b where b.user_id = p.id and b.kind = 'install')),
    'tracked', (select count(*) from player_devices),
    'pushOn', (select count(distinct user_id) from push_subscriptions),
    'byPlatform', coalesce((select jsonb_agg(x order by x.players desc) from (
      select d.platform, count(*) as players,
        count(*) filter (where d.installed_ever or exists (select 1 from app_bonuses b where b.user_id = d.user_id and b.kind = 'install')) as installed,
        count(*) filter (where d.in_app is not null) as "inApp"
      from player_devices d group by d.platform) x), '[]'::jsonb),
    'byBrowser', coalesce((select jsonb_agg(x order by x.players desc) from (
      select coalesce(d.in_app, d.browser) as browser, count(*) as players, count(*) filter (where d.installed_ever) as installed
      from player_devices d group by 1) x), '[]'::jsonb),
    'inApp', coalesce((select jsonb_agg(x order by x.shown desc) from (
      select app, platform, sum(shown)::int as shown, sum(escaped)::int as escaped, sum(stayed)::int as stayed
      from inapp_visits where day > (now() at time zone 'Asia/Dubai')::date - 30 group by app, platform) x), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(x order by x.day) from (
      select (first_at at time zone 'Asia/Dubai')::date as day, count(*) as players, count(*) filter (where installed_ever) as installed
      from player_devices where first_at > now() - interval '30 days' group by 1) x), '[]'::jsonb));
end $$;
revoke all on function public.admin_install_report() from public, anon;
grant execute on function public.admin_install_report() to authenticated;
