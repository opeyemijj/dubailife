-- Keep throwaway records for 7 days only (owner's rule, 2026-12-07): logs, finished requests, spent rate-limit and
-- reminder records, finished game runs. Deleted every night at 03:30 UTC (07:30 in Dubai) by purge_stale_data(),
-- which this replaces (it kept the audit log 2 years, door requests 30 days, notifications 60 days).
--
-- Kept, on purpose (the game or the money depends on them): money (coin_ledger, transfers, payments), anything that
-- stops a reward or email being given twice (mission/goal/season/fun/app-bonus claims, email_campaign_logs, the
-- welcome gift, social_rewards, push_broadcasts), season and tournament points (score_events, season_xp_events: they
-- add up over months), fun_log (lifetime achievements), job interviews passed, unpaid bills, pending requests,
-- unfinished game runs, players' own posts and homes, game results (the public games-played count), invite draw
-- events (the draw's entries), and anonymous daily totals (site_stats, venue_stats, inapp_visits: no names).
-- Chats already go after 7 days (purge-old-messages) and "online now" after an hour.

create or replace function public.purge_stale_data() returns void
language plpgsql security definer set search_path = public as $$
declare
  keep interval := interval '7 days';
  dday date := (now() at time zone 'Asia/Dubai')::date - 7;
begin
  -- Logs.
  delete from audit_log where created_at < now() - keep;
  delete from push_log where created_at < now() - keep;
  delete from email_events where created_at < now() - keep;
  delete from social_notifications where created_at < now() - keep;
  delete from marathon_push_log where called_at < now() - keep;
  -- Rate limits and expired links.
  delete from login_attempts where at < now() - interval '1 day';
  delete from signup_attempts where at < now() - interval '1 hour';
  delete from reset_attempts where at < now() - interval '1 hour';
  delete from password_resets where expires_at < now() - keep;
  -- Requests and invites, once answered or stale (pending ones that matter are younger than a week).
  delete from entry_requests where created_at < now() - keep;
  delete from live_requests where created_at < now() - keep;
  delete from game_invites where created_at < now() - keep;
  delete from game_messages where created_at < now() - keep;
  delete from move_in_requests where status <> 'pending' and coalesce(responded_at, created_at) < now() - keep;
  delete from love_requests where status <> 'pending' and created_at < now() - keep;
  delete from job_applications where status <> 'pending' and created_at < now() - keep;
  -- Daily gifts and paid bills (the welcome gift is kept: it's given once; unpaid bills are still owed).
  delete from local_gifts where kind <> 'welcome' and day < dday;
  delete from daily_bills where paid >= total and day < dday;
  -- Finished game runs (only today's and this week's count for limits and weekly quests).
  delete from level_runs where ended_at is not null and ended_at < now() - keep;
  delete from cafe_shifts where ended_at is not null and ended_at < now() - keep;
  delete from crash_runs where ended_at is not null and ended_at < now() - keep;
  delete from landmark_runs where ended_at is not null and ended_at < now() - keep;
  -- As before.
  delete from ad_campaigns where status in ('cancelled', 'rejected') and created_at < now() - interval '90 days'
    and not exists (select 1 from payments p where p.ref = ad_campaigns.id::text and p.status in ('paid', 'refunded'));
  delete from payments where status in ('requires_payment', 'cancelled', 'failed') and created_at < now() - interval '30 days';
  delete from venue_stats where day < current_date - 400;
  delete from site_stats where day < current_date - 800;
  delete from idea_votes v using ideas i where v.idea_id = i.id and i.hidden and i.updated_at < now() - interval '90 days';
  delete from ideas where hidden and updated_at < now() - interval '90 days';
end $$;
revoke all on function public.purge_stale_data() from public, anon, authenticated;

-- Notifications now go after 7 days here, not 60 in their own job.
select cron.unschedule('social-notifications-tidy') where exists (select 1 from cron.job where jobname = 'social-notifications-tidy');
select cron.unschedule('purge-stale-data') where exists (select 1 from cron.job where jobname = 'purge-stale-data');
select cron.schedule('purge-stale-data', '30 3 * * *', 'select public.purge_stale_data()');
