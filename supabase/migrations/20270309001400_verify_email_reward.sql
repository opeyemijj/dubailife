-- Verified emails (owner, 2026-12-11). Only 13 of 177 players had verified (1 of 106 new in 30 days): the emails go
-- out and the links work, players just don't click. So:
--  1. A reward for verifying: AED 5,000 once (src/data/life/verify-email.json → verify_reward_rule()), paid in full
--     (ref app_bonus:, a new-player reward in earnings.json fullPay), when the link is opened.
--  2. The real-money invite draw counts a friend only once they've verified their email ("verifiedFriends", back on
--     after 20270302000000_invite_draw_counts.sql turned it off), and the winner must be verified too.
-- Signing up and playing never need a verified email. src/data/social/draw.json mirrors draw_config(), checked by
-- scripts/check-life-config.mjs, as is verify_reward_rule().

-- ---------------------------------------------------------------- 1. the reward

create or replace function public.verify_reward_rule() returns jsonb
language sql immutable as $$
  select '{"aed":5000,"ref":"app_bonus:verify-email"}'::jsonb
$$;

alter table public.email_verifications add column if not exists rewarded_at timestamptz;

create or replace function public.verify_email(p_token text)
returns text
language plpgsql security definer
set search_path = public, extensions
as $$
declare v email_verifications; uname text; r jsonb := public.verify_reward_rule();
begin
  if p_token !~ '^[0-9a-f]{64}$' then raise exception 'invalid_link'; end if;
  select * into v from email_verifications where token_hash = digest(p_token, 'sha256') for update;
  if v.user_id is null then raise exception 'invalid_link'; end if;
  if v.verified_at is null then
    if v.expires_at < now() then raise exception 'expired_link'; end if;
    update email_verifications set verified_at = now(), token_hash = null where user_id = v.user_id;
    -- An invite waiting on this player's verification is paid now (if they've played 3 days).
    if exists (select 1 from life_state where user_id = v.user_id and active_days >= 3) then perform public.pay_referral(v.user_id); end if;
  end if;
  -- The reward, once (a player with a profile: the money goes on it).
  if v.rewarded_at is null and exists (select 1 from profiles where id = v.user_id) then
    update email_verifications set rewarded_at = now() where user_id = v.user_id;
    perform public.coin_move(v.user_id, (r ->> 'aed')::bigint, 'grant', 'Verified your email', r ->> 'ref');
  end if;
  select username into uname from profiles where id = v.user_id;
  return coalesce(uname, '');
end $$;

-- Verified with no wallet yet (before finishing setup), or before the reward existed: collect it from the card.
create or replace function public.claim_verify_reward()
returns bigint
language plpgsql security definer
set search_path = public
as $$
declare me uuid := auth.uid(); r jsonb := public.verify_reward_rule(); n int;
begin
  if me is null or not exists (select 1 from profiles where id = me) then raise exception 'not_signed_in'; end if;
  if not public.email_verified(me) then raise exception 'not_verified'; end if;
  update email_verifications set rewarded_at = now() where user_id = me and rewarded_at is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'already_paid'; end if;
  return public.coin_move(me, (r ->> 'aed')::bigint, 'grant', 'Verified your email', r ->> 'ref');
end $$;
revoke all on function public.claim_verify_reward() from public, anon;
grant execute on function public.claim_verify_reward() to authenticated;

-- What the game shows: the email, verified or not, when the last link went, and the reward.
create or replace function public.my_email_status()
returns jsonb
language sql stable security definer
set search_path = public, auth
as $$
  select jsonb_build_object('email', u.email, 'verified', public.email_verified(u.id),
    'sentAt', (select last_sent_at from email_verifications where user_id = u.id),
    'reward', (public.verify_reward_rule() ->> 'aed')::bigint,
    'rewarded', coalesce((select rewarded_at is not null from email_verifications where user_id = u.id), false))
  from auth.users u where u.id = auth.uid()
$$;

-- ---------------------------------------------------------------- 2. the draw

create or replace function public.draw_config() returns jsonb
language sql immutable as $$
  select '{"id":"jan-2027","prizeAed":5000,"target":10,"joinMinutes":0,"verifiedFriends":true,"startsAt":"2026-11-27T00:00:00+04:00","endsAt":"2027-01-31T23:59:59+04:00"}'::jsonb
$$;

/** Does a friend who signed up with someone's link count in the draw? Once they've played joinMinutes and, with
 *  verifiedFriends, verified their email. */
create or replace function public.draw_counts(p_invitee uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (select 1 from profiles p where p.id = p_invitee
                   and coalesce(p.last_seen, p.created_at) - p.created_at >= make_interval(mins => (draw_config() ->> 'joinMinutes')::int))
     and (not coalesce((draw_config() ->> 'verifiedFriends')::boolean, false) or public.email_verified(p_invitee))
$$;

-- The pick: as before, and the winner must have verified their own email.
create or replace function public.admin_draw_pick()
returns jsonb
language plpgsql security definer
set search_path = public
as $$
declare c text := draw_config() ->> 'id'; s timestamptz := (draw_config() ->> 'startsAt')::timestamptz; e timestamptz := (draw_config() ->> 'endsAt')::timestamptz;
        t int := (draw_config() ->> 'target')::int; w uuid; n int;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if now() <= e then raise exception 'draw_still_open'; end if;
  if exists (select 1 from draw_winners where campaign = c) then raise exception 'already_picked'; end if;
  -- One ticket per entry; a random ticket wins. Staff accounts can't win; nor can an unverified email.
  select inviter_id, entries into w, n from (
    select f.inviter_id, (count(*) / t)::int as entries
      from referrals f join profiles p on p.id = f.invitee_id
     where f.created_at between s and e
       and public.draw_counts(f.invitee_id)
       and not public.is_admin(f.inviter_id)
       and public.email_verified(f.inviter_id)
     group by f.inviter_id having count(*) >= t
  ) q, generate_series(1, q.entries) order by random() limit 1;
  if w is null then raise exception 'no_entrants'; end if;
  insert into draw_winners (campaign, user_id, entries, picked_by) values (c, w, n, auth.uid());
  return jsonb_build_object('userId', w, 'entries', n);
end $$;

-- My draw: friends who joined, how many count (verified), how many still need to verify, entries, and whether I'm
-- verified myself (needed to win).
create or replace function public.my_draw()
returns jsonb
language sql stable security definer
set search_path = public
as $$
  select jsonb_build_object(
    'joined', count(*) filter (where counts),
    'pending', count(*) filter (where not counts),
    'entries', (count(*) filter (where counts)) / (draw_config() ->> 'target')::int,
    'open', now() <= (draw_config() ->> 'endsAt')::timestamptz,
    'meVerified', public.email_verified(auth.uid()))
  from draw_friends(auth.uid())
  where auth.uid() is not null
$$;
