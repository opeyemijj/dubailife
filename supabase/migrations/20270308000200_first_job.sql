-- A player's first job is a shift at a food job: the Karak café, KFC or McDonald's (the retention review, 2026-12-08).
-- Visitors can play one before they have an account; "To carry on, get your Emirates ID" signs them up, and the
-- shift they played is paid once here (claim_first_shift: by stars, AED 200 / 400 / 600, as wages). Any finished
-- Karak, KFC or McDonald's shift (or that first one) counts as having a job and having worked a shift, so the
-- "Get a job" goal no longer waits for another player to hire them.

create or replace function public.goal_checks_base()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (select auth.uid() as id)
  select jsonb_build_object(
    'home', public.has_home(me.id),
    'blueprint', exists (select 1 from life_state where user_id = me.id and blueprint is not null),
    'job', exists (select 1 from venture_staff where user_id = me.id)
          or exists (select 1 from cafe_shifts where user_id = me.id and ended_at is not null)
          or exists (select 1 from level_runs where user_id = me.id and game in ('kfc', 'mcd') and ended_at is not null)
          or exists (select 1 from profiles where id = me.id and citizen ? 'firstShift'),
    'shift', exists (select 1 from venture_staff where user_id = me.id and last_shift_day is not null)
          or exists (select 1 from profiles where id = me.id and citizen -> 'job' ->> 'lastShiftAt' is not null)
          or exists (select 1 from cafe_shifts where user_id = me.id and ended_at is not null)
          or exists (select 1 from level_runs where user_id = me.id and game in ('kfc', 'mcd') and ended_at is not null)
          or exists (select 1 from profiles where id = me.id and citizen ? 'firstShift'),
    'course', exists (select 1 from academy_enrolments where user_id = me.id),
    'lesson', exists (select 1 from academy_enrolments where user_id = me.id and passed > 0),
    'graduated', public.has_course(me.id),
    'degree', public.has_degree(me.id),
    'betterJob', exists (select 1 from venture_staff s join venture_jobs j on j.id = s.job_id where s.user_id = me.id and j.requirement <> 'none'),
    'eye', exists (select 1 from driving_progress where user_id = me.id and eye_passed_at is not null),
    'theory', exists (select 1 from driving_progress where user_id = me.id and theory_passed_at is not null),
    'yard', exists (select 1 from driving_progress where user_id = me.id and yard_passed_at is not null),
    'licence', public.has_licence(me.id),
    'car', exists (select 1 from owned_cars where user_id = me.id) or exists (select 1 from car_rentals where user_id = me.id),
    'drove', exists (select 1 from car_parkings where user_id = me.id),
    'friend', exists (select 1 from friendships where me.id in (user_id, friend_id)),
    'friends3', (select count(*) from friendships where me.id in (user_id, friend_id)) >= 3,
    'game', exists (select 1 from game_results where user_id = me.id),
    'saved', (select balance from profiles where id = me.id) >= public.goal_save_target(me.id),
    'invested', exists (select 1 from property_purchases where user_id = me.id)
             or exists (select 1 from venture_members where user_id = me.id and role in ('owner', 'partner')),
    'dating', exists (select 1 from relationships where me.id in (man_id, woman_id)),
    'engaged', exists (select 1 from relationships where me.id in (man_id, woman_id) and engaged_at is not null),
    'married', exists (select 1 from relationships where me.id in (man_id, woman_id) and married_at is not null),
    'saveTarget', public.goal_save_target(me.id)
  ) from me
$function$;

create or replace function public.claim_first_shift(p_job text, p_stars int) returns bigint
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); st int := least(greatest(coalesce(p_stars, 0), 0), 3); amt bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if p_job not in ('karak', 'kfc', 'mcd') then raise exception 'bad_job'; end if;
  -- Once, and only for a new account (the shift was played just before signing up).
  if not exists (select 1 from profiles where id = me and created_at > now() - interval '2 days' and not coalesce(citizen, '{}'::jsonb) ? 'firstShift') then return 0; end if;
  amt := case st when 3 then 600 when 2 then 400 when 1 then 200 else 0 end;
  update profiles set citizen = coalesce(citizen, '{}'::jsonb) || jsonb_build_object('firstShift', jsonb_build_object('job', p_job, 'stars', st, 'at', now()))
  where id = me;
  if amt > 0 then
    perform coin_move(me, amt, 'earn', 'Wages: your first shift (' || case p_job when 'karak' then 'Karak café' when 'kfc' then 'KFC' else 'McDonald''s' end || ')', 'payroll:first-shift');
  end if;
  return amt;
end $$;
revoke all on function public.claim_first_shift(text, int) from public, anon;
grant execute on function public.claim_first_shift(text, int) to authenticated;
