-- The invite draw (AED 5,000, January Draw): every friend who signs up with your link counts. Until now a friend only
-- counted once they had also verified their email and played joinMinutes, and as almost nobody verifies, players saw
-- their friends join but their count stayed at 0. Now a friend counts from sign-up (joinMinutes 0, no email check),
-- for every referral since the draw opened (27 Nov), in the popup (my_draw), the back office and the winner's pick.
-- src/data/social/draw.json mirrors draw_config(), checked by scripts/check-life-config.mjs.

create or replace function public.draw_config() returns jsonb
language sql immutable as $$
  select '{"id":"jan-2027","prizeAed":5000,"target":10,"joinMinutes":0,"startsAt":"2026-11-27T00:00:00+04:00","endsAt":"2027-01-31T23:59:59+04:00"}'::jsonb
$$;

/** Does a friend who signed up with someone's link count in the draw? Yes once they've played joinMinutes (now 0:
    from sign-up). One place for the popup, the back office and the pick. */
create or replace function public.draw_counts(p_invitee uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles p where p.id = p_invitee
                   and coalesce(p.last_seen, p.created_at) - p.created_at >= make_interval(mins => (draw_config() ->> 'joinMinutes')::int))
$$;
revoke all on function public.draw_counts(uuid) from public, anon, authenticated;

create or replace function public.draw_friends(p_user uuid)
returns table (invitee_id uuid, joined_at timestamptz, counts boolean)
language sql stable security definer set search_path = public as $$
  select f.invitee_id, f.created_at, public.draw_counts(f.invitee_id)
    from referrals f
   where f.inviter_id = p_user
     and f.created_at >= (draw_config() ->> 'startsAt')::timestamptz
     and f.created_at <= (draw_config() ->> 'endsAt')::timestamptz
$$;
revoke all on function public.draw_friends(uuid) from public, anon, authenticated;

create or replace function public.admin_draw_report(p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c text := draw_config() ->> 'id'; s timestamptz := (draw_config() ->> 'startsAt')::timestamptz; e timestamptz := (draw_config() ->> 'endsAt')::timestamptz;
        t int := (draw_config() ->> 'target')::int;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  return (
    with refs as (
      select f.inviter_id, f.invitee_id, f.created_at,
             public.draw_counts(f.invitee_id) as counts
        from referrals f join profiles p on p.id = f.invitee_id
       where f.created_at between s and e
    ), per as (
      select inviter_id, count(*) as signups, count(*) filter (where counts) as joined from refs group by inviter_id
    ), ev as (
      select user_id, count(*) filter (where kind = 'view') as views, count(*) filter (where kind = 'whatsapp') as whatsapp, count(*) filter (where kind = 'copy') as copies
        from invite_events where campaign = c group by user_id
    )
    select jsonb_build_object(
      'campaign', c, 'startsAt', s, 'endsAt', e, 'target', t, 'prizeAed', (draw_config() ->> 'prizeAed')::int,
      'totals', jsonb_build_object(
        'viewers', (select count(*) from ev where views > 0),
        'views', (select coalesce(sum(views), 0) from ev),
        'sharers', (select count(*) from ev where whatsapp > 0 or copies > 0),
        'whatsapp', (select coalesce(sum(whatsapp), 0) from ev),
        'copies', (select coalesce(sum(copies), 0) from ev),
        'signups', (select count(*) from refs),
        'joined', (select count(*) from refs where counts),
        'inviters', (select count(*) from per),
        'entrants', (select count(*) from per where joined >= t),
        'entries', (select coalesce(sum(joined / t), 0) from per),
        'players', (select count(*) from profiles),
        'newPlayers', (select count(*) from profiles where created_at between s and e)),
      'daily', coalesce((select jsonb_agg(d order by d ->> 'day' desc) from (
          select jsonb_build_object('day', to_char(day, 'YYYY-MM-DD'),
            'views', (select count(*) from invite_events where campaign = c and kind = 'view' and (created_at at time zone 'Asia/Dubai')::date = day),
            'shares', (select count(*) from invite_events where campaign = c and kind in ('whatsapp', 'copy') and (created_at at time zone 'Asia/Dubai')::date = day),
            'signups', (select count(*) from refs where (created_at at time zone 'Asia/Dubai')::date = day),
            'newPlayers', (select count(*) from profiles where (created_at at time zone 'Asia/Dubai')::date = day)) as d
          from generate_series((now() at time zone 'Asia/Dubai')::date - 13, (now() at time zone 'Asia/Dubai')::date, interval '1 day') as g(day)) x), '[]'::jsonb),
      'top', coalesce((select jsonb_agg(r order by (r ->> 'joined')::int desc, (r ->> 'signups')::int desc) from (
          select jsonb_build_object('userId', p.id, 'username', p.username, 'email', u.email,
            'views', coalesce(ev.views, 0), 'whatsapp', coalesce(ev.whatsapp, 0), 'copies', coalesce(ev.copies, 0),
            'signups', coalesce(per.signups, 0), 'joined', coalesce(per.joined, 0), 'entries', coalesce(per.joined, 0) / t) as r
            from profiles p
            left join per on per.inviter_id = p.id
            left join ev on ev.user_id = p.id
            left join auth.users u on u.id = p.id
           where per.inviter_id is not null or ev.whatsapp > 0 or ev.copies > 0
           order by coalesce(per.joined, 0) desc, coalesce(per.signups, 0) desc, coalesce(ev.whatsapp, 0) desc
           limit greatest(1, least(p_limit, 500))) y), '[]'::jsonb),
      'winner', (select jsonb_build_object('userId', w.user_id, 'username', p.username, 'email', u.email, 'entries', w.entries, 'pickedAt', w.picked_at)
                   from draw_winners w left join profiles p on p.id = w.user_id left join auth.users u on u.id = w.user_id where w.campaign = c)
    )
  );
end $$;
revoke all on function public.admin_draw_report(int) from public, anon;
grant execute on function public.admin_draw_report(int) to authenticated;

create or replace function public.admin_draw_pick() returns jsonb
language plpgsql security definer set search_path = public as $$
declare c text := draw_config() ->> 'id'; s timestamptz := (draw_config() ->> 'startsAt')::timestamptz; e timestamptz := (draw_config() ->> 'endsAt')::timestamptz;
        t int := (draw_config() ->> 'target')::int; w uuid; n int;
begin
  if not public.is_admin() then raise exception 'not_admin'; end if;
  if now() <= e then raise exception 'draw_still_open'; end if;
  if exists (select 1 from draw_winners where campaign = c) then raise exception 'already_picked'; end if;
  -- One ticket per entry; a random ticket wins. Staff accounts can't win.
  select inviter_id, entries into w, n from (
    select f.inviter_id, (count(*) / t)::int as entries
      from referrals f join profiles p on p.id = f.invitee_id
     where f.created_at between s and e
       and public.draw_counts(f.invitee_id)
       and not public.is_admin(f.inviter_id)
     group by f.inviter_id having count(*) >= t
  ) q, generate_series(1, q.entries) order by random() limit 1;
  if w is null then raise exception 'no_entrants'; end if;
  insert into draw_winners (campaign, user_id, entries, picked_by) values (c, w, n, auth.uid());
  return jsonb_build_object('userId', w, 'entries', n);
end $$;
revoke all on function public.admin_draw_pick() from public, anon;
grant execute on function public.admin_draw_pick() to authenticated;

-- ---------------------------------------------------------------- claiming an invite

/** Records who invited me (their @username), in my first 7 days. True once it's recorded (also if it already was), so
    the app keeps the invite until then: a new player is signed in before their profile exists, and the app used to
    drop the invite after that first, too-early try. */
create or replace function public.claim_referral(p_username text) returns boolean
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); inviter uuid;
begin
  if me is null then return false; end if;
  if exists (select 1 from referrals where invitee_id = me) then return true; end if;
  select id into inviter from profiles where username = lower(trim(both '@ ' from p_username));
  if inviter is null or inviter = me then return false; end if;
  if not exists (select 1 from profiles where id = me and created_at > now() - interval '7 days') then return false; end if;
  insert into referrals (invitee_id, inviter_id) values (me, inviter) on conflict do nothing;
  return true;
end $$;
grant execute on function public.claim_referral(text) to authenticated;
