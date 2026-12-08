-- Friends who stay (the retention review, 2026-12-08): when a friend who joined through your link is still playing
-- on their Day 3, you both get AED 10,000 (social reward 'friend_day3', paid in full). Mirrors
-- src/data/social/rewards.json "friendDay3" and earnings.json socialFullPay.

alter table public.social_rewards drop constraint if exists social_rewards_kind_check;
alter table public.social_rewards add constraint social_rewards_kind_check
  check (kind in ('party', 'space', 'invite_join', 'signup', 'game_win', 'attend', 'follow_top', 'mission', 'friend_day3'));

create or replace function public.earn_rule() returns jsonb
language sql immutable as $$
  select '{"factor":0.1,"fullPay":["referral:","social:","party-guest:","ticket-sale:","promoter:","app_bonus:","payroll:","decor-paid:","treated:","lawyer-fee:","bet:","race:","car:","login:","eng:","season:","album:","cafe:"],"socialFullPay":["mission","invite_join","signup","party","follow_top","friend_day3"]}'::jsonb
$$;

create or replace function public.social_rewards_config() returns jsonb
language sql immutable as $$
  select '{"eligibility":{"minAccountDays":3,"verifiedEmail":true,"stayMinutes":10},"party":{"tiers":[{"count":3,"aed":5000},{"count":5,"aed":15000},{"count":10,"aed":50000}]},"space":{"tiers":[{"count":5,"aed":5000},{"count":10,"aed":25000},{"count":20,"aed":50000}]},"inviteJoin":{"aed":5000,"perDay":10},"signup":{"aed":25000,"playMinutes":10},"gameWin":{"aed":2000,"perDay":5},"attend":{"aed":2000,"perDay":1},"followTop":{"aed":5000,"follows":5},"friendDay3":{"aed":10000,"day":3}}'::jsonb
$$;

create or replace function public.settle_social_rewards() returns int
language plpgsql security definer set search_path = public as $$
declare
  cfg jsonb := social_rewards_config(); today date := dubai_day(); paid int := 0;
  r record; best bigint; already bigint; n bigint;
begin
  if not social_rewards_on() then return 0; end if;
  -- Hosting parties: the best single party today sets the day's amount; the difference from what's been paid is paid.
  for r in
    select i.host_id, max((select count(*) from party_counted_guests(i.id))) as guests
      from invites i
     where i.kind in ('house_party', 'pool_party', 'club_night', 'seminar') and not coalesce(i.cancelled, false)
       and dubai_day(i.starts_at) = today and i.starts_at <= now()
     group by i.host_id
  loop
    if not reward_eligible(r.host_id) then continue; end if;
    best := tier_amount(cfg -> 'party' -> 'tiers', r.guests);
    select coalesce(sum(amount), 0) into already from social_rewards where user_id = r.host_id and kind = 'party' and day = today;
    if best > already and pay_social_reward(r.host_id, 'party', today || ':' || best, best - already,
         'hosted a party with ' || r.guests || ' friends') then paid := paid + 1; end if;
  end loop;

  -- Hosting Spaces: the same, by listeners.
  for r in
    select s.host_id, max((select count(*) from space_counted_listeners(s.id))) as listeners
      from space_sessions s where dubai_day(s.started_at) = today group by s.host_id
  loop
    if not reward_eligible(r.host_id) then continue; end if;
    best := tier_amount(cfg -> 'space' -> 'tiers', r.listeners);
    select coalesce(sum(amount), 0) into already from social_rewards where user_id = r.host_id and kind = 'space' and day = today;
    if best > already and pay_social_reward(r.host_id, 'space', today || ':' || best, best - already,
         'hosted a Space with ' || r.listeners || ' listeners') then paid := paid + 1; end if;
  end loop;

  -- Friends who came through the host's invite and stayed.
  for r in
    select j.* from invite_joins j
     where dubai_day(j.created_at) = today
       and ((j.kind = 'party' and j.ref ~ '^\d+$' and j.guest_id in (select party_counted_guests(j.ref::bigint)))
         or (j.kind = 'space' and j.guest_id in (select space_counted_listeners(j.ref))))
  loop
    if not reward_eligible(r.host_id) then continue; end if;
    select count(*) into n from social_rewards where user_id = r.host_id and kind = 'invite_join' and day = today;
    if n >= (cfg -> 'inviteJoin' ->> 'perDay')::int then continue; end if;
    if pay_social_reward(r.host_id, 'invite_join', r.kind || ':' || r.ref || ':' || r.guest_id, (cfg -> 'inviteJoin' ->> 'aed')::bigint,
         'a friend joined from their invite') then paid := paid + 1; end if;
  end loop;

  -- Going to a party or a Space for 10 minutes: once a day.
  for r in
    select distinct g.user_id from invites i, party_counted_guests(i.id) g(user_id)
     where i.kind in ('house_party', 'pool_party', 'club_night', 'seminar') and dubai_day(i.starts_at) = today
    union
    select distinct l.user_id from space_sessions s, space_counted_listeners(s.id) l(user_id) where dubai_day(s.started_at) = today
  loop
    if pay_social_reward(r.user_id, 'attend', today::text, (cfg -> 'attend' ->> 'aed')::bigint, 'joined a party or Space') then paid := paid + 1; end if;
  end loop;

  -- New players who signed up through a link and played 10 minutes: their inviter is paid.
  for r in
    select f.inviter_id, f.invitee_id, p.username from referrals f join profiles p on p.id = f.invitee_id
     where f.created_at > now() - interval '14 days'
       -- Only sign-ups since the rewards were switched on (the switch records when: 'since').
       and f.created_at >= coalesce((setting('social_rewards') ->> 'since')::timestamptz, now())
       and coalesce(p.last_seen, p.created_at) - p.created_at >= make_interval(mins => (cfg -> 'signup' ->> 'playMinutes')::int)
  loop
    if not reward_eligible(r.inviter_id) then continue; end if;
    if pay_social_reward(r.inviter_id, 'signup', r.invitee_id::text, (cfg -> 'signup' ->> 'aed')::bigint,
         '@' || coalesce(r.username, 'someone') || ' joined Dubai Life with their link') then paid := paid + 1; end if;
  end loop;

  -- A friend who's still playing on their Day 3 (the retention review, 2026-12-08): both of them are paid, once.
  for r in
    select f.inviter_id, f.invitee_id, p.username, i.username as inviter_name from referrals f
      join profiles p on p.id = f.invitee_id join profiles i on i.id = f.inviter_id
     where f.created_at > now() - interval '30 days'
       and f.created_at >= coalesce((setting('social_rewards') ->> 'since')::timestamptz, now())
       and dubai_day(coalesce(p.last_seen, p.created_at)) - dubai_day(p.created_at) >= (cfg -> 'friendDay3' ->> 'day')::int - 1
       and public.email_verified(f.invitee_id) and not public.off_leaderboard(f.invitee_id)
  loop
    if reward_eligible(r.inviter_id) and pay_social_reward(r.inviter_id, 'friend_day3', r.invitee_id::text, (cfg -> 'friendDay3' ->> 'aed')::bigint,
         '@' || coalesce(r.username, 'a friend') || ' is still playing on Day 3') then paid := paid + 1; end if;
    if pay_social_reward(r.invitee_id, 'friend_day3', r.inviter_id::text, (cfg -> 'friendDay3' ->> 'aed')::bigint,
         'Day 3 in Dubai with @' || coalesce(r.inviter_name, 'your friend')) then paid := paid + 1; end if;
  end loop;

  return paid;
end $$;
revoke all on function public.settle_social_rewards() from public, anon, authenticated;
