-- Big Missions on the new money scale (see *_economy_rebalance.sql): AED 25,000 per friend who joins (5 make
-- AED 125,000), AED 250,000 for the party of 10, AED 400,000 for the chain of 3. Mirrors src/data/social/missions.json.

create or replace function public.mission_config() returns jsonb
language sql immutable as $$
  select '{"joinMinutes":10,"missions":[{"id":"invite5","target":5,"aed":125000},{"id":"party10","target":10,"aed":250000},{"id":"chain3","target":3,"aed":400000}]}'::jsonb
$$;
