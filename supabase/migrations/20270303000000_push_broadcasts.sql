-- Push notifications from the back office (/admin/push): an admin writes one (or picks an update from
-- src/data/updates.json) and sends it to every player's devices, players seen lately, or only their own devices
-- as a test. The app sends them (api/admin/push); the database checks the admin, hands over the devices, keeps
-- a log and drops devices the push service says are gone. An update can only be announced once.

create table if not exists public.push_broadcasts (
  id bigint generated always as identity primary key,
  title text not null,
  body text not null,
  url text not null default '/home',
  audience text not null check (audience in ('all', 'active', 'me')),
  update_id text,
  sent_by uuid references auth.users (id) on delete set null,
  devices int not null default 0,
  sent int,
  failed int,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
-- An update is announced to players once (tests to your own devices don't count).
create unique index if not exists push_broadcasts_update_once on public.push_broadcasts (update_id) where update_id is not null and audience <> 'me';
alter table public.push_broadcasts enable row level security;
drop policy if exists "admins read push broadcasts" on public.push_broadcasts;
create policy "admins read push broadcasts" on public.push_broadcasts for select using (public.is_admin());

/** Starts a broadcast: logs it and returns the devices to send to. Admins only. */
create or replace function public.admin_push_start(p_title text, p_body text, p_url text, p_audience text, p_update_id text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_targets jsonb;
begin
  perform require_admin(array['admin']);
  p_title := btrim(coalesce(p_title, '')); p_body := btrim(coalesce(p_body, ''));
  if p_title = '' or p_body = '' then raise exception 'missing_text'; end if;
  if length(p_title) > 80 or length(p_body) > 240 then raise exception 'too_long'; end if;
  if p_audience not in ('all', 'active', 'me') then raise exception 'bad_audience'; end if;
  -- Tapping it can only open a page in the game.
  if p_url is null or left(p_url, 1) <> '/' or left(p_url, 2) = '//' or position('\' in p_url) > 0 then p_url := '/home'; end if;
  if p_update_id is not null and p_audience <> 'me' and exists (select 1 from push_broadcasts where update_id = p_update_id and audience <> 'me') then
    raise exception 'already_sent';
  end if;
  -- No accidental double send: one broadcast to players per 2 minutes.
  if p_audience <> 'me' and exists (select 1 from push_broadcasts where audience <> 'me' and created_at > now() - interval '2 minutes') then
    raise exception 'too_soon';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb) into v_targets
  from push_subscriptions s join profiles p on p.id = s.user_id
  where case p_audience
    when 'me' then s.user_id = auth.uid()
    when 'active' then p.last_seen > now() - interval '14 days'
    else true end;

  insert into push_broadcasts (title, body, url, audience, update_id, sent_by, devices)
  values (p_title, p_body, p_url, p_audience, p_update_id, auth.uid(), jsonb_array_length(v_targets))
  returning id into v_id;
  perform log_audit('push_broadcast', p_audience, jsonb_build_object('id', v_id, 'title', p_title, 'update', p_update_id, 'devices', jsonb_array_length(v_targets)));
  return jsonb_build_object('id', v_id, 'url', p_url, 'targets', v_targets);
end $$;
revoke all on function public.admin_push_start(text, text, text, text, text) from public, anon;
grant execute on function public.admin_push_start(text, text, text, text, text) to authenticated;

/** The result of a broadcast, and devices the push service says are gone. */
create or replace function public.admin_push_done(p_id bigint, p_sent int, p_failed int, p_gone text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform require_admin(array['admin']);
  update push_broadcasts set sent = p_sent, failed = p_failed, done_at = now() where id = p_id and sent_by = auth.uid() and done_at is null;
  if found and p_gone is not null then delete from push_subscriptions where endpoint = any (p_gone); end if;
end $$;
revoke all on function public.admin_push_done(bigint, int, int, text[]) from public, anon;
grant execute on function public.admin_push_done(bigint, int, int, text[]) to authenticated;

/** How many devices each audience reaches, for the back office. */
create or replace function public.admin_push_reach() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform require_admin(array['admin']);
  return jsonb_build_object(
    'all', (select count(*) from push_subscriptions),
    'allPlayers', (select count(distinct user_id) from push_subscriptions),
    'active', (select count(*) from push_subscriptions s join profiles p on p.id = s.user_id where p.last_seen > now() - interval '14 days'),
    'me', (select count(*) from push_subscriptions where user_id = auth.uid()));
end $$;
revoke all on function public.admin_push_reach() from public, anon;
grant execute on function public.admin_push_reach() to authenticated;
