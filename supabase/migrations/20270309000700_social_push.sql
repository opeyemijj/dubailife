-- Push notifications for friend requests and follows (owner, 2026-12-09), sent by the database so every way of
-- adding a friend or following someone (Gram, profiles, the phone, rooms, Top users…) notifies, once:
--  * a friend request: "New friend request 🤝 · @you wants to be friends" (to them), and when it's accepted
--    "Friend request accepted 🤝" (to whoever asked);
--  * a follow: "New follower 👤 · @you started following you" (to them), once a day per follower.
-- A row goes into push_outbox (only for players with notifications on) and the app is called to send it
-- (/api/push/social, with a secret from Vault); a cron each minute sends anything a call missed. The app used to
-- send the friend pushes itself from a few screens; it no longer does, so nothing comes twice.

create table if not exists public.push_outbox (
  id bigserial primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  title text not null,
  body text not null,
  url text not null,
  tag text,
  created_at timestamptz not null default now(),
  taken_at timestamptz
);
create index if not exists push_outbox_waiting on public.push_outbox (created_at) where taken_at is null;
create index if not exists push_outbox_tag on public.push_outbox (user_id, tag, created_at);
alter table public.push_outbox enable row level security; -- no policies: only the functions below touch it

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'social_push_secret') then
    perform vault.create_secret(gen_random_uuid()::text, 'social_push_secret');
  end if;
end $$;

/** Asks the app to send what's waiting. */
create or replace function public.social_push_kick() returns void
language plpgsql security definer set search_path = public as $$
declare secret text;
begin
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'social_push_secret';
  perform net.http_post(url := 'https://mydubailife.app/api/push/social',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', secret), body := '{}'::jsonb);
end $$;
revoke all on function public.social_push_kick() from public, anon, authenticated;

/** Queues a push for a player with notifications on (none for the same tag within p_once), and sends it now. */
create or replace function public.queue_push(p_user uuid, p_title text, p_body text, p_url text, p_tag text, p_once interval default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or not exists (select 1 from push_subscriptions where user_id = p_user) then return; end if;
  if p_once is not null and exists (select 1 from push_outbox where user_id = p_user and tag = p_tag and created_at > now() - p_once) then return; end if;
  insert into push_outbox (user_id, title, body, url, tag) values (p_user, left(p_title, 80), left(p_body, 240), p_url, p_tag);
  perform social_push_kick();
end $$;
revoke all on function public.queue_push(uuid, text, text, text, text, interval) from public, anon, authenticated;

create or replace function public.tg_friend_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    select '@' || username into who from profiles where id = new.user_id;
    perform queue_push(new.friend_id, 'New friend request 🤝', coalesce(who, 'Someone') || ' wants to be friends with you!',
      '/gram?inbox=requests', 'friend-req-' || new.user_id, interval '1 day');
  elsif new.status = 'accepted' and (tg_op = 'INSERT' or old.status is distinct from 'accepted') then
    select '@' || username into who from profiles where id = new.friend_id;
    perform queue_push(new.user_id, 'Friend request accepted 🤝', coalesce(who, 'Your friend') || ' accepted your friend request!',
      '/phone?tab=contacts', 'friend-acc-' || new.friend_id, interval '1 day');
  end if;
  return null;
end $$;
drop trigger if exists friend_push on public.friendships;
create trigger friend_push after insert or update of status on public.friendships for each row execute function public.tg_friend_push();

create or replace function public.tg_follow_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if new.follower_id = new.followee_id then return null; end if;
  select username into who from profiles where id = new.follower_id;
  perform queue_push(new.followee_id, 'New follower 👤', '@' || coalesce(who, 'someone') || ' started following you',
    case when who is null then '/gram' else '/u/' || who end, 'follow-' || new.follower_id, interval '1 day');
  return null;
end $$;
drop trigger if exists follow_push on public.follows;
create trigger follow_push after insert on public.follows for each row execute function public.tg_follow_push();

/** For the app, with the secret: what to send, each row handed over once (and only if under an hour old). */
create or replace function public.social_push_take(p_secret text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare out jsonb;
begin
  if p_secret is null or p_secret is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'social_push_secret') then raise exception 'forbidden'; end if;
  with due as (
    update push_outbox set taken_at = now()
     where taken_at is null and created_at > now() - interval '1 hour'
     returning *
  )
  select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
           'title', d.title, 'body', d.body, 'url', d.url, 'tag', d.tag)), '[]'::jsonb)
    into out from due d join push_subscriptions s on s.user_id = d.user_id;
  return out;
end $$;
grant execute on function public.social_push_take(text) to anon, authenticated;

create or replace function public.social_push_done(p_secret text, p_gone text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_secret is null or p_secret is distinct from (select decrypted_secret from vault.decrypted_secrets where name = 'social_push_secret') then raise exception 'forbidden'; end if;
  delete from push_subscriptions where endpoint = any (p_gone);
end $$;
grant execute on function public.social_push_done(text, text[]) to anon, authenticated;

/** Each minute: send anything a call missed, and forget what's a week old. */
create or replace function public.social_push_tick() returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from push_outbox where created_at < now() - interval '7 days';
  if exists (select 1 from push_outbox where taken_at is null and created_at > now() - interval '1 hour') then perform social_push_kick(); end if;
end $$;
revoke all on function public.social_push_tick() from public, anon, authenticated;

select cron.unschedule('social-push') where exists (select 1 from cron.job where jobname = 'social-push');
select cron.schedule('social-push', '* * * * *', 'select public.social_push_tick()');
