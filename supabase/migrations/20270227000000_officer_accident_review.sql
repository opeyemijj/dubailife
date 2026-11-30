-- Police officers decide on accidents (owner's decision, 2026-12-01). A crash is still a fine and the impound, never an
-- arrest (*_accident_no_arrest.sql). But when a player works as a Dubai Police officer, the accident report is assigned
-- to one of them: within 24 hours they either release the driver (no charges, nothing more to pay) or charge them to
-- court (a hearing in 24 hours; guilty is a further AED 5,000 court fine and the officer's AED 500 bounty, as before).
-- No decision in time: the report closes with no charges. With no player officer on the force, nothing changes.
-- A report under review isn't an open case: it doesn't freeze your money or stop you taking a job.
-- Numbers mirror src/data/economy/city-services.json → police (accidentReviewHours, hearingHours) and
-- src/data/cars/cars.json → driving (accidentFine, impoundDays, revokeAfterAccidents); scripts/check-life-config.mjs.

alter table public.cases drop constraint if exists cases_status_check;
alter table public.cases add constraint cases_status_check check (status in ('open', 'cleared', 'guilty', 'review', 'dropped'));
alter table public.cases add column if not exists review_until timestamptz;
-- The RTA fine an accident report goes with (so the accident isn't counted twice on your licence).
alter table public.cases add column if not exists fine_id bigint references public.traffic_fines (id) on delete set null;
create index if not exists cases_officer on public.cases (officer_id, status);

/** Accidents since your current licence was issued (all of them if you have none): the accident fines, and the old
    accident cases from before there were fines. */
create or replace function public.accidents_on_licence(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  with since as (select coalesce((select issued_at from driving_progress where user_id = p_user), (select revoked_at from driving_progress where user_id = p_user), '-infinity'::timestamptz) t)
  select ((select count(*) from cases, since where suspect_id = p_user and kind = 'accident' and fine_id is null and status <> 'review' and status <> 'dropped' and created_at >= since.t)
        + (select count(*) from traffic_fines, since where user_id = p_user and kind = 'accident' and issued_at >= since.t))::int
$$;

/** A crash: the RTA fine (charged now) and the car impounded; the third accident on a licence revokes it. With a player
    police officer on the force, the report goes to one of them to release or charge.
    Returns {fineId, fine, paid, impounded, rental, accidents, revoked, reviewCase, officer}. */
create or replace function public.car_accident(p_kind text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d record; fid bigint; bal bigint; amt bigint; n int; revoked boolean := false; fine bigint := 5000;
  officer uuid; cid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into d from public.drive_car(p_kind, p_id);
  if p_kind = 'owned' then
    update owned_cars set impounded_until = now() + interval '3 days' where id = p_id and user_id = me;
  elsif p_kind = 'rental' then
    -- The rental company takes the car back and keeps the deposit for the damage.
    update car_rentals set returned_at = now() where id = p_id and user_id = me;
  end if;
  select balance into bal from profiles where id = me for update;
  amt := least(greatest(coalesce(bal, 0), 0), fine);
  insert into traffic_fines (user_id, kind, amount, reason, charged, paid, seen)
    values (me, 'accident', fine, 'Caused a traffic accident', true, amt, true) returning id into fid;
  if amt > 0 then perform coin_move(me, -amt, 'spend', 'RTA fine: traffic accident', 'fine:rta:' || fid); end if;
  n := public.accidents_on_licence(me);
  if n >= 3 and public.has_licence(me) then
    revoked := true;
    update traffic_fines set reason = 'Caused a traffic accident (third on this licence: licence revoked)' where id = fid;
    update driving_progress set issued_at = null, licence_no = null, theory_passed_at = null, yard_passed_at = null, road_passed_at = null,
      revoked_at = now(), revocations = revocations + 1
      where user_id = me;
  end if;
  -- A player officer on the force gets the report (Locals never charge an accident).
  select s.user_id into officer from venture_staff s join venture_jobs j on j.id = s.job_id
    where j.service = 'police' and s.user_id <> me order by random() limit 1;
  if officer is not null then
    insert into cases (suspect_id, officer_id, held, reason, kind, status, review_until, fine_id)
      values (me, officer, 0, case when revoked then 'Caused a traffic accident (licence revoked)' else 'Caused a traffic accident' end,
              'accident', 'review', now() + interval '24 hours', fid)
      returning id into cid;
  end if;
  return jsonb_build_object('fineId', fid, 'fine', fine, 'paid', amt, 'impounded', p_kind = 'owned', 'rental', p_kind = 'rental',
    'accidents', n, 'revoked', revoked, 'reviewCase', cid, 'officer', (select username from profiles where id = officer));
end $$;
grant execute on function public.car_accident(text, bigint) to authenticated;

/** Reports nobody decided on in time close with no charges. */
create or replace function public.close_stale_reviews(p_user uuid) returns void
language sql security definer set search_path = public as $$
  update cases set status = 'dropped', verdict_at = now()
  where status = 'review' and review_until <= now() and (suspect_id = p_user or officer_id = p_user)
$$;
revoke all on function public.close_stale_reviews(uuid) from public, anon, authenticated;

/** The officer on an accident report decides: release the driver (no charges) or charge them to court (a hearing in
    24 hours). Only the assigned officer, still on the force, before the report times out. Returns the case. */
create or replace function public.officer_decide(p_case bigint, p_charge boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cases;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.service_of(me) is distinct from 'police' then raise exception 'not_an_officer'; end if;
  select * into c from cases where id = p_case and officer_id = me for update;
  if c.id is null then raise exception 'not_your_report'; end if;
  if c.status <> 'review' or c.review_until <= now() then raise exception 'already_decided'; end if;
  if c.suspect_id = me then raise exception 'not_your_report'; end if;
  if p_charge then
    update cases set status = 'open', hearing_at = now() + interval '24 hours', review_until = now() where id = c.id returning * into c;
  else
    update cases set status = 'dropped', verdict_at = now(), review_until = now() where id = c.id returning * into c;
  end if;
  perform public.add_points(me, 'career', 5, 'report:' || c.id);
  return jsonb_build_object('id', c.id, 'status', c.status, 'hearingAt', c.hearing_at);
end $$;
grant execute on function public.officer_decide(bigint, boolean) to authenticated;

/** Everything the phone's Clinic and Dubai Police apps need: overdue hearings ruled on and stale reports closed first.
    Officers see their accident reports (to release or charge) and their arrests. */
create or replace function public.my_services() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  perform public.close_stale_reviews(me);
  for cid in select cases.id from cases where suspect_id = me and status = 'open' and hearing_at <= now() loop perform public.judge_case(cid); end loop;
  return jsonb_build_object(
    'service', public.service_of(me),
    'fee', case when public.service_of(me) in ('doctor', 'lawyer') then public.fee_of(me, public.service_of(me)) end,
    'illness', (select jsonb_build_object('kind', kind, 'since', since) from illnesses where user_id = me),
    'waiting', (select jsonb_build_object('id', c.id, 'doctor', p.username, 'fee', c.fee, 'since', c.created_at)
                from consults c join profiles p on p.id = c.doctor_id where c.patient_id = me and c.status = 'waiting'),
    'patients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'patient', p.username, 'kind', c.kind, 'fee', c.fee, 'since', c.created_at) order by c.created_at)
                from consults c join profiles p on p.id = c.patient_id where c.doctor_id = me and c.status = 'waiting'), '[]'::jsonb),
    'cases', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'held', c.held, 'reason', c.reason, 'status', c.status, 'fine', c.fine,
                'lawyerKind', c.lawyer_kind, 'lawyer', (select username from profiles where id = c.lawyer_id), 'defence', c.defence,
                'officer', (select username from profiles where id = c.officer_id), 'hearingAt', c.hearing_at, 'verdictAt', c.verdict_at, 'createdAt', c.created_at,
                'kind', c.kind, 'jailUntil', c.jail_until, 'reviewUntil', c.review_until)
                order by c.created_at desc) from cases c where c.suspect_id = me and (c.status in ('open', 'review') or c.verdict_at > now() - interval '7 days')), '[]'::jsonb),
    'clients', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'client', p.username, 'held', c.held, 'reason', c.reason, 'defence', c.defence,
                'status', c.status, 'hearingAt', c.hearing_at) order by c.created_at desc)
                from cases c join profiles p on p.id = c.suspect_id where c.lawyer_id = me and (c.status = 'open' or c.verdict_at > now() - interval '7 days')), '[]'::jsonb),
    'arrests', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'suspect', p.username, 'held', c.held, 'status', c.status,
                'kind', c.kind, 'reason', c.reason, 'createdAt', c.created_at, 'reviewUntil', c.review_until, 'hearingAt', c.hearing_at,
                'fine', c.fine, 'rtaFine', (select f.amount from traffic_fines f where f.id = c.fine_id),
                'accidents', case when c.kind = 'accident' then public.accidents_on_licence(c.suspect_id) end)
                order by (c.status = 'review') desc, c.created_at desc)
                from cases c join profiles p on p.id = c.suspect_id where c.officer_id = me and (c.status = 'review' or c.created_at > now() - interval '7 days')), '[]'::jsonb)
  );
end $$;
grant execute on function public.my_services() to authenticated;
