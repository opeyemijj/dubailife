-- A shift worked before signing up pays what the game showed (the re-test, 2026-12-09: a 16-coin Karak shift showed
-- AED 48, but 0 stars paid AED 0 and the shift was cleared, so "Your first pay is waiting" paid nothing).
-- Pays the shown amount (capped at AED 600, the most a first shift earns: 3 stars at Karak, level 1 at KFC/McD), or
-- the stars' amount if that's more. Once per account, now also for an account that already existed (logging in after
-- a guest shift), still only once (citizen.firstShift).
drop function if exists public.claim_first_shift(text, int);

create or replace function public.claim_first_shift(p_job text, p_stars int, p_aed bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); st int := least(greatest(coalesce(p_stars, 0), 0), 3); amt bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_job not in ('karak', 'kfc', 'mcd') then raise exception 'bad_job'; end if;
  if not exists (select 1 from profiles where id = me and not coalesce(citizen, '{}'::jsonb) ? 'firstShift') then return 0; end if;
  amt := greatest(case st when 3 then 600 when 2 then 400 when 1 then 200 else 0 end, least(greatest(coalesce(p_aed, 0), 0), 600));
  update profiles set citizen = coalesce(citizen, '{}'::jsonb) || jsonb_build_object('firstShift', jsonb_build_object('job', p_job, 'stars', st, 'aed', amt, 'at', now()))
  where id = me;
  if amt > 0 then
    perform coin_move(me, amt, 'earn', 'Wages: your first shift (' || case p_job when 'karak' then 'Karak café' when 'kfc' then 'KFC' else 'McDonald''s' end || ')', 'payroll:first-shift');
  end if;
  return amt;
end $$;
revoke all on function claim_first_shift(text, int, bigint) from public, anon;
grant execute on function claim_first_shift(text, int, bigint) to authenticated;

-- The tester's account above: its 0-star claim paid nothing; pay the AED 48 it showed (once: the payroll key).
do $$
declare u uuid;
begin
  select id into u from profiles where username = 'opeyemidubai001' and (citizen -> 'firstShift' ->> 'stars') = '0' and citizen -> 'firstShift' ->> 'aed' is null;
  if u is not null then
    perform coin_move(u, 48, 'earn', 'Wages: your first shift (Karak café)', 'payroll:first-shift');
    update profiles set citizen = jsonb_set(citizen, '{firstShift,aed}', '48'::jsonb) where id = u;
  end if;
end $$;
