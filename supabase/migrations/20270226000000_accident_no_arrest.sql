-- A crash on the road is no longer an arrest (owner's decision, 2026-12-01): nobody goes to a cell. Dubai Police impound
-- your car for 3 days (release it early in My Car) and the RTA fines you AED 5,000 on the spot, taken from your wallet
-- (as much as you have) like a speed-camera fine, and listed with your fines in My Car. A rental goes back to the company
-- (it keeps the deposit). Accidents still count towards losing your licence: the third since it was issued revokes it.
-- Numbers mirror src/data/cars/cars.json → driving (accidentFine, impoundDays, revokeAfterAccidents; scripts/check-life-config.mjs).

alter table public.traffic_fines drop constraint if exists traffic_fines_kind_check;
alter table public.traffic_fines add constraint traffic_fines_kind_check check (kind in ('speeding', 'parking_unpaid', 'bad_parking', 'accident'));

/** Accidents since your current licence was issued (all of them if you have none): the old accident cases and the
    accident fines since. */
create or replace function public.accidents_on_licence(p_user uuid) returns int
language sql stable security definer set search_path = public as $$
  with since as (select coalesce((select issued_at from driving_progress where user_id = p_user), (select revoked_at from driving_progress where user_id = p_user), '-infinity'::timestamptz) t)
  select ((select count(*) from cases, since where suspect_id = p_user and kind = 'accident' and created_at >= since.t)
        + (select count(*) from traffic_fines, since where user_id = p_user and kind = 'accident' and issued_at >= since.t))::int
$$;

/** A crash: the RTA fine (charged now) and the car impounded; the third accident on a licence revokes it.
    Returns {fineId, fine, paid, impounded, rental, accidents, revoked}. */
create or replace function public.car_accident(p_kind text, p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); d record; fid bigint; bal bigint; amt bigint; n int; revoked boolean := false; fine bigint := 5000;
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
  return jsonb_build_object('fineId', fid, 'fine', fine, 'paid', amt, 'impounded', p_kind = 'owned', 'rental', p_kind = 'rental',
    'accidents', n, 'revoked', revoked);
end $$;
grant execute on function public.car_accident(text, bigint) to authenticated;
