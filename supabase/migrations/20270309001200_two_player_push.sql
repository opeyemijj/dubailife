-- A push for every action between two players (owner, 2026-12-09: "Always send push notification for every action
-- that involves 2 users. Friend request, sending love emoji, booking a doctor, booking a decorator, anything").
-- Already pushed before this: friend requests and acceptances, follows (server), and messages, comments and replies,
-- door knocks, party invites, stickers, store gifts and live requests (the sender's app, /api/push/send).
-- Added here, on the server so it can't be missed: likes (posts, comments, homes) and mentions; love (a date, being
-- asked to be partners, a proposal, and the answers; a breakup), weddings (booked, invited, gifts), relatives, moving
-- in; a doctor booked and their answer; a decorator booked and every step of the job; a lawyer hired, being reported
-- to the police; game invites; money sent; trades and market sales; trip invites and answers; someone joining your
-- party, your crew or the game from your invite; a key to your home; a job application and its answer; the door
-- answered; help arriving; your car stolen.
-- Never to yourself, never between players who have blocked each other, only to players who turned notifications on
-- (queue_push), and repeats of the same thing within a short time are sent once (the tag and interval).

/** '@username' (or 'Someone'). */
create or replace function public.push_who(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select '@' || username from profiles where id = p_user), 'Someone')
$$;

/** One player's action, pushed to the other: not to themselves, not between blocked players. Never fails the action. */
create or replace function public.push_between(p_to uuid, p_from uuid, p_title text, p_body text, p_url text, p_tag text, p_once interval default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_to is null or p_to is not distinct from p_from then return; end if;
  if p_from is not null and public.social_blocked(p_to, p_from) then return; end if;
  perform public.queue_push(p_to, p_title, coalesce(nullif(p_body, ''), 'Tap to see it.'), p_url, p_tag, p_once);
exception when others then null;
end $$;
revoke all on function public.push_between(uuid, uuid, text, text, text, text, interval) from public, anon, authenticated;

create or replace function public.tg_two_player_push() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); n record := new; o record; w text; other uuid; t trips; rel relationships; v text; c text;
  ins boolean := tg_op = 'INSERT';
begin
  if not ins then o := old; end if;
  case tg_table_name

  -- ---------------------------------------------------------------- likes and mentions (the ❤️s)
  when 'social_notifications' then
    if ins then
      w := push_who(n.actor_id);
      if n.kind = 'like' then
        perform push_between(n.user_id, n.actor_id, '❤️ ' || w || ' liked your post', n.snippet, '/gram?post=' || n.post_id, 'like-' || n.post_id, interval '1 hour');
      elsif n.kind = 'comment_like' then
        perform push_between(n.user_id, n.actor_id, '❤️ ' || w || ' liked your comment', n.snippet, '/gram?post=' || n.post_id, 'clike-' || n.comment_id, interval '1 hour');
      elsif n.kind = 'mention' then
        perform push_between(n.user_id, n.actor_id, '📣 ' || w || ' mentioned you', n.snippet, '/gram?post=' || n.post_id, 'mention-' || coalesce(n.comment_id, n.post_id) || '-' || n.actor_id, interval '10 minutes');
      end if;
      -- Follows, comments and replies are pushed already (tg_follow_push, the commenter's app).
    end if;
  when 'home_likes' then
    if ins then
      perform push_between(n.owner, n.liker, '❤️ ' || push_who(n.liker) || ' liked your home', 'Your home got a like this week.', '/home', 'homelike-' || n.liker, interval '1 day');
    end if;

  -- ---------------------------------------------------------------- love and family
  when 'love_requests' then
    w := push_who(case when ins then n.from_id else n.to_id end);
    if ins then
      perform push_between(n.to_id, n.from_id,
        case n.kind when 'propose' then '💍 ' || w || ' proposed to you!' when 'date' then '💕 ' || w || ' asked you on a date' else '💕 ' || w || ' wants to be your partner' end,
        coalesce(n.message, case when n.place is not null then 'At ' || n.place else 'Open Hayati to answer.' end), '/home?open=hayati', 'love-' || n.id);
    elsif n.status is distinct from o.status and n.status in ('accepted', 'declined') then
      perform push_between(n.from_id, n.to_id,
        case when n.status = 'accepted' then (case n.kind when 'propose' then '💍 ' || w || ' said yes!' when 'date' then '💕 ' || w || ' said yes to the date' else '💕 ' || w || ' said yes!' end)
             else '💔 ' || w || ' said no this time' end,
        null, '/home?open=hayati', 'love-' || n.id);
    end if;
  when 'relationships' then
    if not ins and n.status = 'ended' and o.status is distinct from 'ended' then
      other := case when n.ended_by = n.man_id then n.woman_id when n.ended_by = n.woman_id then n.man_id end;
      perform push_between(other, n.ended_by, '💔 ' || push_who(n.ended_by) || ' ended your relationship', null, '/home?open=hayati', 'rel-end-' || n.id);
    end if;
  when 'weddings' then
    if ins then
      select * into rel from relationships where id = n.relationship_id;
      other := case when n.paid_by = rel.man_id then rel.woman_id else rel.man_id end;
      perform push_between(other, n.paid_by, '💒 ' || push_who(n.paid_by) || ' booked your wedding!', 'See the date and the guest list.', '/wedding/' || n.code, 'wedding-' || n.id);
    end if;
  when 'wedding_guests' then
    if ins and n.user_id is distinct from me then
      select r.* into rel from weddings wd join relationships r on r.id = wd.relationship_id where wd.id = n.wedding_id;
      if n.user_id not in (rel.man_id, rel.woman_id) then
        perform push_between(n.user_id, me, '💌 You''re invited to a wedding', push_who(rel.man_id) || ' & ' || push_who(rel.woman_id) || ' are getting married. RSVP now.',
          '/wedding/' || (select code from weddings where id = n.wedding_id), 'wedguest-' || n.wedding_id);
      end if;
    end if;
  when 'wedding_gifts' then
    if ins then
      select r.* into rel from weddings wd join relationships r on r.id = wd.relationship_id where wd.id = n.wedding_id;
      perform push_between(rel.man_id, n.from_id, '🎁 ' || push_who(n.from_id) || ' sent a wedding gift', 'AED ' || to_char(n.amount, 'FM999,999,999') || coalesce(': ' || n.message, ''), '/home?open=hayati', 'wedgift-' || n.id);
      perform push_between(rel.woman_id, n.from_id, '🎁 ' || push_who(n.from_id) || ' sent a wedding gift', 'AED ' || to_char(n.amount, 'FM999,999,999') || coalesce(': ' || n.message, ''), '/home?open=hayati', 'wedgift-' || n.id);
    end if;
  when 'family_links' then
    if ins then
      perform push_between(n.to_id, n.from_id, '👨‍👩‍👧 ' || push_who(n.from_id) || ' added you as family', 'They say you''re their ' || n.relation || '. Open Hayati to answer.', '/home?open=hayati', 'family-' || n.id);
    elsif n.status is distinct from o.status and n.status in ('accepted', 'declined') then
      perform push_between(n.from_id, n.to_id, case when n.status = 'accepted' then '👨‍👩‍👧 ' || push_who(n.to_id) || ' accepted: you''re family' else '👨‍👩‍👧 ' || push_who(n.to_id) || ' declined your family request' end,
        null, '/home?open=hayati', 'family-' || n.id);
    end if;
  when 'move_in_requests' then
    -- from_id: whose home it is; to_id: who's asked to move in.
    if ins then
      perform push_between(n.to_id, n.from_id, '🏠 ' || push_who(n.from_id) || ' asked you to move in', 'Live together in their home. Open Hayati to answer.', '/home?open=hayati', 'movein-' || n.id);
    elsif n.status is distinct from o.status and n.status in ('accepted', 'declined') then
      perform push_between(n.from_id, n.to_id, case when n.status = 'accepted' then '🏠 ' || push_who(n.to_id) || ' is moving in with you!' else '🏠 ' || push_who(n.to_id) || ' isn''t moving in for now' end,
        null, '/home', 'movein-' || n.id);
    end if;

  -- ---------------------------------------------------------------- services between players
  when 'consults' then
    if ins then
      perform push_between(n.doctor_id, n.patient_id, '🩺 ' || push_who(n.patient_id) || ' booked a consultation with you', 'For ' || coalesce(n.kind, 'a check-up') || '. Open the clinic to see them.', '/home?open=clinic', 'consult-' || n.id);
    elsif n.status is distinct from o.status then
      other := case me when n.doctor_id then n.patient_id when n.patient_id then n.doctor_id end;
      perform push_between(other, me,
        case when n.status = 'treated' then '🩺 ' || push_who(me) || ' treated you' when n.status = 'cancelled' then '🩺 ' || push_who(me) || ' cancelled the consultation' else '🩺 Your consultation: ' || n.status end,
        null, '/home?open=clinic', 'consult-' || n.id);
    end if;
  when 'decor_jobs' then
    if ins then
      perform push_between(n.decorator_id, n.client_id, '🛋️ ' || push_who(n.client_id) || ' booked you to decorate', 'Fee AED ' || to_char(n.fee, 'FM999,999,999') || '. Open Decor to accept.', '/home?open=decor', 'decor-' || n.id);
    elsif n.status is distinct from o.status then
      other := case me when n.decorator_id then n.client_id when n.client_id then n.decorator_id end;
      if me is null and n.status = 'done' then
        -- Finished by the clock: the client hears it from the decorator.
        perform push_between(n.client_id, n.decorator_id, '🛋️ ' || push_who(n.decorator_id) || ' finished decorating your home', 'Go and see it!', '/home', 'decor-' || n.id);
        return null;
      end if;
      perform push_between(other, me, '🛋️ ' || push_who(me) || case n.status
          when 'working' then ' started decorating your home' when 'done' then ' finished the decorating'
          when 'cancelled' then ' cancelled the decorating job' else ' updated the decorating job: ' || n.status end,
        null, '/home?open=decor', 'decor-' || n.id);
    end if;
  when 'cases' then
    if ins and n.sender_id is not null then
      perform push_between(n.suspect_id, n.sender_id, '🚓 ' || push_who(n.sender_id) || ' reported you to Dubai Police', coalesce(n.reason, 'Hire a lawyer in Dubai Police.'), '/home?open=court', 'case-' || n.id);
    elsif not ins and n.lawyer_id is not null and n.lawyer_id is distinct from o.lawyer_id then
      perform push_between(n.lawyer_id, n.suspect_id, '⚖️ ' || push_who(n.suspect_id) || ' hired you as their lawyer', 'Open Dubai Police to take the case.', '/home?open=court', 'case-' || n.id);
    end if;

  -- ---------------------------------------------------------------- play, money and trades
  when 'game_invites' then
    if ins then
      perform push_between(n.to_id, n.from_id, '🎮 ' || push_who(n.from_id) || ' invited you to play', initcap(replace(coalesce(n.game, 'a game'), '-', ' ')) || '. Join them now.', '/games/' || n.game || '?room=' || n.code, 'game-' || n.id);
    end if;
  when 'transfers' then
    if ins then
      perform push_between(n.to_id, n.from_id, '💸 ' || push_who(n.from_id) || ' sent you AED ' || to_char(n.amount, 'FM999,999,999'), coalesce(nullif(n.note, ''), case when n.place is not null then 'At ' || n.place end), '/phone?tab=alerts', 'money-' || n.id);
    end if;
  when 'trade_offers' then
    if ins then
      perform push_between(n.to_id, n.from_id, '🔁 ' || push_who(n.from_id) || ' wants to trade with you', 'Open your album to answer.', '/album', 'trade-' || n.id);
    elsif n.status is distinct from o.status and n.status in ('accepted', 'declined') then
      perform push_between(n.from_id, n.to_id, '🔁 ' || push_who(n.to_id) || case when n.status = 'accepted' then ' accepted your trade' else ' declined your trade' end, null, '/album', 'trade-' || n.id);
    end if;
  when 'market_listings' then
    if not ins and n.buyer_id is not null and o.buyer_id is null then
      perform push_between(n.seller_id, n.buyer_id, '💰 ' || push_who(n.buyer_id) || ' bought your listing', 'For AED ' || to_char(n.price, 'FM999,999,999') || '.', '/store', 'market-' || n.id);
    end if;
  when 'trip_guests' then
    select * into t from trips where id = n.trip_id;
    if ins then
      perform push_between(n.user_id, t.booker_id, '✈️ ' || push_who(t.booker_id) || ' invited you on a trip', 'To ' || initcap(replace(t.to_city, '-', ' ')) || '. Answer in Hayati.', '/home?open=hayati', 'trip-' || n.trip_id);
    elsif n.status is distinct from o.status and n.status in ('accepted', 'declined') then
      perform push_between(t.booker_id, n.user_id, '✈️ ' || push_who(n.user_id) || case when n.status = 'accepted' then ' is coming on your trip' else ' can''t come on your trip' end, null, '/fly', 'trip-' || n.trip_id);
    end if;
  when 'invite_joins' then
    if ins then
      perform push_between(n.host_id, n.guest_id, '🎉 ' || push_who(n.guest_id) || case n.kind when 'party' then ' is coming to your party' when 'space' then ' joined your Space' else ' joined from your invite' end, null, '/home?open=invites', 'join-' || n.host_id || '-' || n.guest_id || '-' || coalesce(n.ref, ''));
    end if;
  when 'referrals' then
    if ins then
      perform push_between(n.inviter_id, n.invitee_id, '🙌 ' || push_who(n.invitee_id) || ' joined Dubai Life from your invite', 'Say hello and show them around.', '/u/' || (select username from profiles where id = n.invitee_id), 'ref-' || n.invitee_id);
    end if;
  when 'crew_members' then
    if ins then
      select owner_id, name into other, c from crews where id = n.crew_id;
      perform push_between(other, n.user_id, '🛡️ ' || push_who(n.user_id) || ' joined your crew', c, '/crews', 'crew-' || n.crew_id || '-' || n.user_id);
    end if;

  -- ---------------------------------------------------------------- homes, jobs and the rest
  when 'flat_guests' then
    if ins and me is not null then
      perform push_between(n.user_id, me, '🔑 ' || push_who(me) || ' gave you a key to their home', null, '/home', 'key-' || n.flat_id);
    end if;
  when 'entry_requests' then
    -- The knock is pushed by the visitor's app; the answer is pushed here.
    if not ins and n.status is distinct from o.status and n.status in ('approved', 'denied') then
      perform push_between(n.visitor_id, me, case when n.status = 'approved' then '🚪 ' || push_who(me) || ' let you in' else '🚪 ' || push_who(me) || ' didn''t open the door' end, null, '/home', 'knock-' || n.id);
    end if;
  when 'job_applications' then
    select vj.title, vj.venture_id::text into c, v from venture_jobs vj join ventures vv on vv.id = vj.venture_id where vj.id = n.job_id and not coalesce(vv.system, false);
    if v is not null then
      if ins then
        for other in select user_id from venture_members where venture_id = v::bigint and role in ('owner', 'partner') loop
          perform push_between(other, n.user_id, '📝 ' || push_who(n.user_id) || ' applied for ' || c, 'Open your business to answer.', '/ventures', 'apply-' || n.job_id || '-' || n.user_id);
        end loop;
      elsif n.status is distinct from o.status and me is distinct from n.user_id then
        perform push_between(n.user_id, me, case when n.status in ('hired', 'accepted') then '💼 You got the job: ' || c else '💼 Your application for ' || c || ': ' || n.status end, null, '/jobs', 'apply-' || n.job_id || '-' || n.user_id);
      end if;
    end if;
  when 'help_requests' then
    if not ins and coalesce(cardinality(n.helpers), 0) > coalesce(cardinality(o.helpers), 0) then
      other := n.helpers[cardinality(n.helpers)];
      perform push_between(n.user_id, other, '🙌 ' || push_who(other) || ' is helping you', null, '/home', 'help-' || n.id || '-' || other);
    end if;
  when 'owned_cars' then
    if not ins and n.is_stolen and not coalesce(o.is_stolen, false) then
      perform push_between(n.user_id, n.stolen_by, '🚨 Your car was stolen!', 'Your ' || initcap(replace(n.car, '-', ' ')) || ' is gone. Report it in Dubai Police.', '/garage', 'stolen-' || n.id);
    end if;
  else null;
  end case;
  return null;
exception when others then
  -- A notification must never break the action itself.
  return null;
end $$;

do $$
declare tbl text;
begin
  foreach tbl in array array['social_notifications', 'home_likes', 'love_requests', 'relationships', 'weddings', 'wedding_guests', 'wedding_gifts',
    'family_links', 'move_in_requests', 'consults', 'decor_jobs', 'cases', 'game_invites', 'transfers', 'trade_offers', 'market_listings',
    'trip_guests', 'invite_joins', 'referrals', 'crew_members', 'flat_guests', 'entry_requests', 'job_applications', 'help_requests', 'owned_cars'] loop
    execute format('drop trigger if exists two_player_push on public.%I', tbl);
    execute format('create trigger two_player_push after insert or update on public.%I for each row execute function public.tg_two_player_push()', tbl);
  end loop;
end $$;
