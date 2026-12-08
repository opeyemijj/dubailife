-- Renting a car needs no driving licence (owner, 2026-12-09): any player with an account can rent one and drive it.
-- Buying a car still needs the licence (buy_car). Same as before otherwise: today's price, 1, 7 or 30 days, the
-- AED 1,500 deposit, one rental at a time.

create or replace function public.rent_car(p_company text, p_car text, p_days integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); daily bigint := (public.car_price(p_car))[2] * public.price_x(); cost bigint; rid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.car_offered(p_company, p_car) is distinct from 'rent' then raise exception 'not_offered'; end if;
  if p_days not in (1, 7, 30) then raise exception 'bad_days'; end if;
  if exists (select 1 from car_rentals where user_id = me and returned_at is null and ends_at > now()) then raise exception 'already_renting'; end if;
  cost := round(daily * p_days * case p_days when 7 then 0.85 when 30 then 0.65 else 1 end);
  insert into car_rentals (user_id, car, company, days, cost, deposit, ends_at) values (me, p_car, p_company, p_days, cost, 1500, now() + make_interval(days => p_days)) returning id into rid;
  perform coin_move(me, -(cost + 1500), 'spend', 'Car rental and deposit', 'rental:' || rid);
  return rid;
end $function$;
revoke all on function public.rent_car(text, text, integer) from public, anon;
grant execute on function public.rent_car(text, text, integer) to authenticated;

-- Driving a rented car without a licence is allowed: only an owned car (a licence lost after three accidents) is
-- stopped at the RTA checkpoint.
create or replace function public.arrest_unlicensed_driver(p_car_id bigint, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  cid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.has_licence(me) then
    return jsonb_build_object('hasLicence', true);
  end if;
  if p_kind = 'rental' then
    return jsonb_build_object('rental', true);
  end if;

  insert into cases (suspect_id, held, reason, status, fine)
    values (me, 1000, 'Driving without a valid driving licence (unlicensed operator on public road)', 'open', 3000)
    returning id into cid;

  if p_kind = 'owned' and p_car_id is not null then
    update owned_cars set impounded_until = now() + interval '3 days' where id = p_car_id and user_id = me;
  end if;

  return jsonb_build_object('arrested', true, 'caseId', cid, 'impounded', true);
end $function$;
