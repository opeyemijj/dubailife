-- Friend rewards pay for friends who stay (owner, 2026-12-09, after the re-test found AED 25,000 per friend after 10
-- minutes invited fake accounts): AED 2,500 when a friend joins with your link and plays 10 minutes, then AED 25,000
-- to both of you when they're back on their Day 3. Big Missions on the same scale: invite 5 shows AED 137,500
-- (5 x 2,500 + 5 x 25,000), the party of 10 pays AED 50,000, the chain of 3 AED 75,000.
-- Mirrors src/data/social/rewards.json and missions.json (scripts/check-life-config.mjs).

create or replace function public.mission_config() returns jsonb
language sql immutable as $$
  select '{"joinMinutes":10,"missions":[{"id":"invite5","target":5,"aed":137500},{"id":"party10","target":10,"aed":50000},{"id":"chain3","target":3,"aed":75000}]}'::jsonb
$$;

create or replace function public.social_rewards_config() returns jsonb
language sql immutable as $$
  select '{"party":{"tiers":[{"aed":5000,"count":3},{"aed":15000,"count":5},{"aed":50000,"count":10}]},"space":{"tiers":[{"aed":5000,"count":5},{"aed":25000,"count":10},{"aed":50000,"count":20}]},"attend":{"aed":2000,"perDay":1},"signup":{"aed":2500,"playMinutes":10},"gameWin":{"aed":2000,"perDay":5},"followTop":{"aed":5000,"follows":5},"friendDay3":{"aed":25000,"day":3},"inviteJoin":{"aed":5000,"perDay":10},"eligibility":{"stayMinutes":10,"verifiedEmail":true,"minAccountDays":3}}'::jsonb
$$;
