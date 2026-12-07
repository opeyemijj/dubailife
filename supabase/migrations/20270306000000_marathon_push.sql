-- The marathon reminder goes out 30 minutes before the start (was 15), and to every player with notifications on,
-- not only those signed up: entrants are told their bib and to get to the start line, everyone else that there's
-- still time to sign up (marathon_register is open until the gun). Still once per race (marathon_push_log).
-- The minutes mirror src/data/life/marathon.json → pushMinutes (scripts/check-life-config.mjs).

create or replace function public.marathon_push_tick() returns void
language plpgsql security definer set search_path = public as $$
declare r timestamptz := public.marathon_start(); secret text;
begin
  if now() < r - interval '30 minutes' or now() >= r then return; end if;
  insert into marathon_push_log (race) values (r) on conflict do nothing;
  if not found then return; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'marathon_push_secret';
  perform net.http_post(
    url := 'https://mydubailife.app/api/push/marathon',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', secret),
    body := jsonb_build_object('race', r));
end $$;
revoke all on function public.marathon_push_tick() from public, anon, authenticated;

-- Every device with notifications on; bib is null for players who haven't signed up for this race.
create or replace function public.marathon_push_targets(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r timestamptz := public.marathon_start();
begin
  if p_secret is null or p_secret is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'marathon_push_secret') then raise exception 'forbidden'; end if;
  update marathon_push_log set claimed_at = now() where race = r and claimed_at is null;
  if not found then return jsonb_build_object('race', r, 'targets', '[]'::jsonb); end if;
  return jsonb_build_object('race', r, 'targets', coalesce((select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth, 'bib', e.bib))
    from push_subscriptions s left join marathon_entries e on e.user_id = s.user_id and e.race = r), '[]'::jsonb));
end $$;
revoke all on function public.marathon_push_targets(text) from public;
grant execute on function public.marathon_push_targets(text) to anon, authenticated;
