-- Expensive cities, part 2 (owner's call, 2026-12-04: "Dubai, Abu Dhabi and Qatar are expensive cities. Make the life
-- expensive over there in terms of daily living and in terms of things the user buy."). Config:
-- src/data/economy/cost-of-living.json, checked by scripts/check-life-config.mjs.
--
-- 1. price_x(): what players pay for things is 3x the price lists. The server applies it where it charges for cars
--    (buy and rent), hotels, halls, flights, family trips, duty free, nannies and fuel; the app applies it everywhere
--    else (src/lib/prices.ts). The price rules themselves (car_price, flight_fare…) keep the base price, because fines,
--    bail, lawyers' fees and race prizes are worked out from them and stay as they are.
-- 2. Homes the game sells and lets (no player owner) cost 3x. Homes players list keep the price they set.
-- 3. The Blueprint's living costs (rent without a home on the map, commute, phone, fitness) at 3x; money sent home
--    stays what the player chooses.
-- 4. Daily bills by lifestyle, on top of the Blueprint: pay_daily_bills() charges once a day you play (not for days
--    away, not on day one): household basics, each home on the map you own or rent by its size, your cars by their
--    value, your children. What you can't pay is owed and settled as soon as you can.

create or replace function public.price_x() returns int
language sql immutable as $$ select 3 $$;
grant execute on function public.price_x() to authenticated;

-- buy_car: the car at today's price (insurance follows it)
create or replace function public.buy_car(p_dealer text, p_car text, p_color text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); price bigint := (public.car_price(p_car))[1] * public.price_x(); ins bigint; plate text; cid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not public.has_licence(me) then raise exception 'needs_licence'; end if;
  if public.car_offered(p_dealer, p_car) is distinct from 'buy' then raise exception 'not_offered'; end if;
  if not public.car_paint_ok(p_color) then raise exception 'unknown_color'; end if;
  ins := greatest(1500, price * 3 / 100);
  -- A Dubai plate: a letter code and five digits.
  plate := chr(65 + floor(random() * 26)::int) || ' ' || lpad((floor(random() * 99999) + 1)::text, 5, '0');
  insert into owned_cars (user_id, car, dealer, price, plate, registered_until, insured_until, color)
    values (me, p_car, p_dealer, price, plate, now() + interval '1 year', now() + interval '1 year', lower(p_color)) returning id into cid;
  perform coin_move(me, -(price + ins + 420), 'spend', 'Car purchase, insurance and registration', 'car:' || cid);
  return jsonb_build_object('id', cid, 'plate', plate, 'insurance', ins, 'registration', 420, 'total', price + ins + 420, 'color', lower(p_color));
end $function$;

-- rent_car: the daily rate at today's price (the deposit stays 1,500)
create or replace function public.rent_car(p_company text, p_car text, p_days integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); daily bigint := (public.car_price(p_car))[2] * public.price_x(); cost bigint; rid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if not public.has_licence(me) then raise exception 'needs_licence'; end if;
  if public.car_offered(p_company, p_car) is distinct from 'rent' then raise exception 'not_offered'; end if;
  if p_days not in (1, 7, 30) then raise exception 'bad_days'; end if;
  if exists (select 1 from car_rentals where user_id = me and returned_at is null and ends_at > now()) then raise exception 'already_renting'; end if;
  cost := round(daily * p_days * case p_days when 7 then 0.85 when 30 then 0.65 else 1 end);
  insert into car_rentals (user_id, car, company, days, cost, deposit, ends_at) values (me, p_car, p_company, p_days, cost, 1500, now() + make_interval(days => p_days)) returning id into rid;
  perform coin_move(me, -(cost + 1500), 'spend', 'Car rental and deposit', 'rental:' || rid);
  return rid;
end $function$;

-- rent_car_fake: the same daily rate with a fake licence
create or replace function public.rent_car_fake(p_company text, p_car text, p_days integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); daily bigint := (public.car_price(p_car))[2] * public.price_x(); cost bigint; rid bigint; cid bigint; officer uuid;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.has_licence(me) then raise exception 'has_licence'; end if;
  if public.car_offered(p_company, p_car) is distinct from 'rent' then raise exception 'not_offered'; end if;
  if p_days not in (1, 7, 30) then raise exception 'bad_days'; end if;
  if exists (select 1 from cases where suspect_id = me and status = 'open') then raise exception 'already_charged'; end if;
  if exists (select 1 from car_rentals where user_id = me and returned_at is null and ends_at > now()) then raise exception 'already_renting'; end if;
  if random() < 0.75 then
    select s.user_id into officer from venture_staff s join venture_jobs j on j.id = s.job_id where j.service = 'police' and s.user_id <> me order by random() limit 1;
    insert into cases (suspect_id, officer_id, held, reason, kind, jail_until)
      values (me, officer, 0, 'Tried to rent a car with a fake driving licence', 'fake_licence', now() + interval '3 hours') returning id into cid;
    return jsonb_build_object('caught', true, 'caseId', cid);
  end if;
  cost := round(daily * p_days * case p_days when 7 then 0.85 when 30 then 0.65 else 1 end);
  insert into car_rentals (user_id, car, company, days, cost, deposit, ends_at, fake) values (me, p_car, p_company, p_days, cost, 1500, now() + make_interval(days => p_days), true) returning id into rid;
  perform coin_move(me, -(cost + 1500), 'spend', 'Car rental and deposit', 'rental:' || rid);
  return jsonb_build_object('caught', false, 'rentalId', rid);
end $function$;

-- book_hotel: the night at today's price
create or replace function public.book_hotel(p_place text, p_hotel text, p_suite text, p_nights integer)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); per bigint := hotel_suite_rule(p_suite) * public.price_x(); sid bigint; floor_no int; room text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if per is null then raise exception 'bad_suite'; end if;
  if p_nights not in (1, 2, 3, 7) then raise exception 'bad_nights'; end if;
  if p_place !~ '^[a-z0-9-]{2,60}$' then raise exception 'bad_hotel'; end if;
  if exists (select 1 from hotel_stays where user_id = me and status in ('booked', 'checked_in') and check_out_by > now()) then raise exception 'already_staying'; end if;
  -- A room number to match the suite: the higher the suite, the higher the floor.
  floor_no := case p_suite when 'presidential' then 60 + floor(random() * 10)::int when 'royal' then 40 + floor(random() * 15)::int else 20 + floor(random() * 15)::int end;
  room := floor_no || lpad((1 + floor(random() * 12))::int::text, 2, '0');
  insert into hotel_stays (user_id, place_id, hotel_name, suite, nights, per_night, total, room, check_out_by)
    values (me, p_place, left(coalesce(p_hotel, p_place), 80), p_suite, p_nights, per, per * p_nights, room, now() + make_interval(days => p_nights))
    returning id into sid;
  perform coin_move(me, -(per * p_nights), 'spend', 'Hotel: ' || p_suite || ' suite at ' || left(coalesce(p_hotel, p_place), 60) || ', ' || p_nights || ' night' || case when p_nights = 1 then '' else 's' end, 'hotel:' || sid);
  return sid;
end $function$;

-- hotel_room_service: room service at today's price
create or replace function public.hotel_room_service(p_stay bigint, p_item text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s hotel_stays; price bigint := hotel_service_price(p_item) * public.price_x();
begin
  if price is null then raise exception 'bad_item'; end if;
  select * into s from hotel_stays where id = p_stay and user_id = auth.uid();
  if s.id is null or s.status <> 'checked_in' or s.check_out_by <= now() then raise exception 'not_staying'; end if;
  return coin_move(auth.uid(), -price, 'spend', 'Room service: ' || p_item || ' at ' || s.hotel_name, 'hotel:' || s.id || ':' || p_item);
end $function$;

-- book_hall: the hall, guests and vendors at today's prices
create or replace function public.book_hall(p_hall text, p_type text, p_starts_at timestamp with time zone, p_guests integer, p_vendors text[], p_title text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid(); h jsonb := public.hall_rule(p_hall); total bigint; v text; b hall_bookings; c text;
  ends timestamptz := p_starts_at + interval '4 hours';
  route text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if h is null then raise exception 'unknown_hall'; end if;
  if p_type not in ('wedding', 'engagement', 'mehndi', 'birthday', 'baby-shower', 'gender-reveal', 'graduation', 'anniversary', 'gala', 'eid') then raise exception 'bad_event_type'; end if;
  if p_guests not in (20, 50, 100, 200) or p_guests > (h ->> 'capacity')::int then raise exception 'bad_guests'; end if;
  if p_starts_at < now() + interval '1 hour' or p_starts_at > now() + interval '30 days' then raise exception 'bad_time'; end if;
  -- Free unless another booking, or a party someone made at the hall's venue, overlaps.
  if exists (select 1 from hall_bookings where hall = p_hall and status = 'booked' and tstzrange(starts_at, ends_at) && tstzrange(p_starts_at, ends))
     or exists (select 1 from invites where invites.place_id = h ->> 'place' and invites.venue_id = p_hall and not cancelled and starts_at < ends and ends_at > p_starts_at) then
    raise exception 'hall_booked';
  end if;
  total := (h ->> 'base')::int + (h ->> 'perGuest')::int * p_guests;
  foreach v in array coalesce(p_vendors, '{}') loop
    if public.hall_vendor_price(v, p_guests) is null then raise exception 'bad_vendor'; end if;
    total := total + public.hall_vendor_price(v, p_guests);
  end loop;
  total := total * public.price_x();
  insert into hall_bookings (host_id, hall, event_type, title, starts_at, ends_at, guests, vendors, cost)
    values (me, p_hall, p_type, left(coalesce(nullif(trim(p_title), ''), 'Our event'), 60), p_starts_at, ends, p_guests,
            (select array(select distinct unnest(coalesce(p_vendors, '{}')))), total)
    returning * into b;
  perform coin_move(me, -total, 'spend', 'Hall booking: ' || (h ->> 'name'), 'hall:' || b.id);
  -- The party invite: guests RSVP and arrive in the hall itself (/hall/<booking>), as they do to any party.
  route := '/hall/' || b.id;
  c := public.new_invite_code();
  insert into invites (code, kind, host_id, title, label, route, place_id, venue_id, starts_at, ends_at, max_guests)
    values (c, 'dinner', me, b.title, left((h ->> 'name'), 80), route, h ->> 'place', p_hall, p_starts_at, ends, p_guests);
  update hall_bookings set invite_code = c where id = b.id;
  return jsonb_build_object('id', b.id, 'code', c, 'cost', total);
end $function$;

-- book_flight: the fare at today's price
create or replace function public.book_flight(p_from text, p_to text, p_class text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); fare bigint := flight_fare(p_from, p_to, p_class) * public.price_x(); fid bigint; seat text; need text := visa_country(p_to);
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if fare is null then raise exception 'bad_route'; end if;
  if p_from <> player_city(me) then raise exception 'wrong_city'; end if;
  if need is not null then
    perform my_visa(need); -- an application whose review is done is approved now
    if not has_visa(me, need) then raise exception 'visa_required'; end if;
  end if;
  update flights set status = 'cancelled' where user_id = me and status in ('booked', 'boarded');
  seat := case p_class
    when 'first' then (1 + floor(random() * 3))::int || (array['A','D','G','K'])[1 + floor(random() * 4)::int]
    when 'business' then (6 + floor(random() * 8))::int || (array['A','D','G','K'])[1 + floor(random() * 4)::int]
    else (20 + floor(random() * 40))::int || (array['A','B','C','D','E','F','G','H','K'])[1 + floor(random() * 9)::int] end;
  insert into flights (user_id, from_city, to_city, class, fare, seat) values (me, p_from, p_to, p_class, fare, seat) returning id into fid;
  perform coin_move(me, -fare, 'spend', 'Flight: Dubai Life Airways, ' || initcap(replace(p_from, '-', ' ')) || ' to ' || initcap(replace(p_to, '-', ' ')) || ' (' || p_class || ')', 'flight:' || fid);
  return jsonb_build_object('id', fid, 'seat', seat, 'fare', fare, 'class', p_class, 'from', p_from, 'to', p_to);
end $function$;

-- book_family_trip: fares at today's price (children's fares follow)
create or replace function public.book_family_trip(p_from text, p_to text, p_class text, p_purpose text, p_partners uuid[], p_kids bigint[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); fare bigint := flight_fare(p_from, p_to, p_class) * public.price_x(); need text := visa_country(p_to);
        partners uuid[] := coalesce(p_partners, '{}'); kids bigint[] := coalesce(p_kids, '{}');
        kid_fare bigint; total bigint; fid bigint; seat text; tid bigint; p uuid; n int := 0; reveal bigint; first_partner uuid;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if fare is null then raise exception 'bad_route'; end if;
  if p_from <> player_city(me) then raise exception 'wrong_city'; end if;
  if p_purpose not in ('vacation', 'honeymoon', 'babymoon', 'gender_reveal') then raise exception 'bad_purpose'; end if;
  if need is not null then
    perform my_visa(need);
    if not has_visa(me, need) then raise exception 'visa_required'; end if;
  end if;
  if cardinality(partners) > 4 or cardinality(kids) > 8 then raise exception 'too_many'; end if;
  foreach p in array partners loop
    if p = me or not are_partners(me, p) then raise exception 'not_your_partner'; end if;
  end loop;
  -- Children of mine who've been born.
  if exists (select 1 from unnest(kids) k where not exists (select 1 from children c where c.id = k and me in (c.mother_id, c.father_id) and c.due_at <= now())) then
    raise exception 'not_your_child';
  end if;
  if p_purpose = 'honeymoon' and not exists (select 1 from relationships where status = 'married' and (man_id = me or woman_id = me)
       and (cardinality(partners) = 0 or (case when man_id = me then woman_id else man_id end) = any (partners))) then
    raise exception 'not_married';
  end if;
  if p_purpose in ('babymoon', 'gender_reveal') then
    select id into reveal from children where me in (mother_id, father_id) and due_at > now() order by due_at limit 1;
    if reveal is null then raise exception 'not_expecting'; end if;
  end if;

  kid_fare := round(fare * (trip_rule() ->> 'kidFare')::numeric);
  total := fare + fare * cardinality(partners) + kid_fare * cardinality(kids);
  update flights set status = 'cancelled' where user_id = me and status in ('booked', 'boarded');
  seat := random_seat(p_class);
  insert into flights (user_id, from_city, to_city, class, fare, seat) values (me, p_from, p_to, p_class, fare + kid_fare * cardinality(kids), seat) returning id into fid;
  insert into trips (booker_id, flight_id, from_city, to_city, class, purpose, kids, reveal_child, fare)
    values (me, fid, p_from, p_to, p_class, p_purpose, kids, case when p_purpose = 'gender_reveal' then reveal end, total) returning id into tid;
  foreach p in array partners loop
    n := n + 1;
    first_partner := coalesce(first_partner, p);
    insert into trip_guests (trip_id, user_id, fare, seat) values (tid, p, fare, seat_beside(seat, n + cardinality(kids)));
  end loop;
  perform coin_move(me, -total, 'spend', 'Family trip: Dubai Life Airways, ' || initcap(replace(p_from, '-', ' ')) || ' to ' || initcap(replace(p_to, '-', ' '))
    || ' (' || 1 + cardinality(partners) + cardinality(kids) || ' travellers, ' || p_class || ')', 'trip:' || tid);
  if cardinality(partners) > 0 or cardinality(kids) > 0 or p_purpose <> 'vacation' then
    perform feed_post(me, 'trip', jsonb_build_object('purpose', p_purpose, 'to', p_to, 'kids', cardinality(kids), 'partners', cardinality(partners)), first_partner, 'trip:' || tid);
  end if;
  return jsonb_build_object('id', fid, 'seat', seat, 'fare', total, 'class', p_class, 'from', p_from, 'to', p_to, 'trip', tid);
end $function$;

-- buy_duty_free: at today's price
create or replace function public.buy_duty_free(p_item text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); price bigint := duty_free_price(p_item) * public.price_x();
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if price is null then raise exception 'bad_item'; end if;
  perform coin_move(me, -price, 'spend', 'Duty free: ' || replace(p_item, '-', ' '), 'duty-free:' || p_item);
  return price;
end $function$;

-- hire_nanny: at today's price
create or replace function public.hire_nanny(p_child bigint, p_plan text)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); c children; days int; price int; until timestamptz;
begin
  select * into c from children where id = p_child and me in (mother_id, father_id) for update;
  if c.id is null then raise exception 'not_your_child'; end if;
  days := case p_plan when 'week' then 7 when 'month' then 30 end;
  price := case p_plan when 'week' then 1500 when 'month' then 5000 end;
  if days is null then raise exception 'bad_plan'; end if;
  price := price * public.price_x();
  perform coin_move(me, -price, 'spend', 'Nanny for ' || coalesce(c.name, 'your baby'), 'nanny:' || c.id || ':' || extract(epoch from clock_timestamp()));
  until := greatest(coalesce(c.nanny_until, now()), now(), c.due_at) + make_interval(days => days);
  update children set nanny_until = until where id = c.id;
  return until;
end $function$;

-- refuel: fuel and charging at today's price
create or replace function public.refuel(p_kind text, p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d record; e numeric[]; added numeric; cost bigint;
begin
  select * into d from public.drive_car(p_kind, p_id);
  e := public.car_energy(d.car);
  added := round(e[1] * (100 - d.fuel) / 100, 1);
  cost := ceil(added * case when e[3] = 1 then 0.7 else 2.95 end * public.price_x());
  if cost > 0 then perform coin_move(auth.uid(), -cost, 'spend', case when e[3] = 1 then 'Tesla Supercharger' else 'ENOC fuel' end, 'fuel:' || p_kind || ':' || p_id); end if;
  if p_kind = 'owned' then update owned_cars set fuel = 100 where id = p_id; else update car_rentals set fuel = 100 where id = p_id; end if;
  return jsonb_build_object('added', added, 'cost', cost, 'electric', e[3] = 1);
end $function$;

-- hire_decor: the pieces are priced by the app at today's prices, so the cap on them follows
create or replace function public.hire_decor(p_decorator uuid, p_studio text, p_tier text, p_costs bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); f bigint; jid bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if public.decor_touches(p_studio) is null then raise exception 'bad_studio'; end if;
  if p_costs < 0 or p_costs > 500000 * public.price_x() then raise exception 'bad_costs'; end if;
  if exists (select 1 from decor_jobs where client_id = me and not applied and status <> 'cancelled') then raise exception 'already_decorating'; end if;
  if p_decorator is null or p_decorator = me or public.service_of(p_decorator) is distinct from 'decorator' then raise exception 'not_a_decorator'; end if;
  f := public.fee_of(p_decorator, 'decorator');
  insert into decor_jobs (client_id, decorator_id, studio, tier, fee, costs, status)
    values (me, p_decorator, p_studio, left(p_tier, 40), f, p_costs, 'requested')
    returning id into jid;
  if p_costs > 0 then perform coin_move(me, -p_costs, 'spend', 'Interior decorator: finish and pieces', 'decor:' || jid); end if;
  if f > 0 then perform coin_move(me, -f, 'spend', 'Decorator fee (held)', 'decor-fee:' || jid); end if;
  return jsonb_build_object('id', jid, 'fee', f);
end $function$;

-- 2. The game's own homes at today's prices.
update public.flats set
  rent_price = case when rent_price is null then null else round(rent_price * 3 / 500.0) * 500 end,
  sale_price = case when sale_price is null then null else round(sale_price * 3 / 50000.0) * 50000 end
where owner_id is null;

-- 3. The Blueprint at today's prices (money sent home stays as chosen).
create or replace function public.blueprint_monthly(p_user uuid, p jsonb)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select case when p is null then 0 else
    ((case when public.has_home(p_user) then 0 else coalesce(public.blueprint_price('housing', p->>'housing'), 0) end)
    + coalesce(public.blueprint_price('commute', p->>'commute'), 0)
    + coalesce(public.blueprint_price('telecom', p->>'telecom'), 0)
    + coalesce(public.blueprint_price('fitness', p->>'fitness'), 0)) * public.price_x()
    + coalesce((p->>'remittance')::int, 0)
  end
$function$;

-- 4. Daily bills.
create or replace function public.bill_rule() returns jsonb
language sql immutable as $$ select '{"household":100,"homes":{"bed_space":0,"studio":60,"one_bedroom":100,"two_bedroom":150,"three_bedroom":220,"duplex":300,"townhouse":350,"penthouse":600,"villa":900,"mansion":2500,"ballroom":2500},"carPerThousand":0.4,"child":120}'::jsonb $$;

/** A home's size, as the app works it out (lib/furniture housingTierFor). */
create or replace function public.home_tier(p_type text, p_bedrooms int) returns text
language sql immutable as $$
  select case
    when lower(coalesce(p_type, '')) like '%mansion%' then 'mansion'
    when lower(coalesce(p_type, '')) like '%townhouse%' then 'townhouse'
    when lower(coalesce(p_type, '')) like '%villa%' then 'villa'
    when lower(coalesce(p_type, '')) like '%penthouse%' then 'penthouse'
    when lower(coalesce(p_type, '')) like '%duplex%' then 'duplex'
    when lower(coalesce(p_type, '')) like '%studio%' then 'studio'
    when lower(coalesce(p_type, '')) like '%bed%space%' or lower(coalesce(p_type, '')) like '%shared%' then 'bed_space'
    when coalesce(p_bedrooms, 0) >= 3 then 'three_bedroom'
    when p_bedrooms = 2 then 'two_bedroom'
    when p_bedrooms = 1 then 'one_bedroom'
    else 'studio' end
$$;

create table if not exists public.daily_bills (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  total bigint not null check (total >= 0),
  paid bigint not null default 0 check (paid >= 0 and paid <= total),
  parts jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.daily_bills enable row level security;
drop policy if exists "see own bills" on public.daily_bills;
create policy "see own bills" on public.daily_bills for select using (user_id = auth.uid());

/** What a player's day costs: [{id, label, icon, amount}] and the total. */
create or replace function public.bill_for(p_user uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r jsonb := bill_rule(); parts jsonb := '[]'::jsonb; total bigint := 0; amt bigint; h record;
  kids int; car_value bigint;
begin
  amt := (r ->> 'household')::bigint;
  parts := parts || jsonb_build_object('id', 'household', 'icon', '🛒', 'label', 'Household: groceries, toiletries and laundry', 'amount', amt);
  total := total + amt;
  -- Each home I own or rent (a home I rent out to someone else is theirs to run).
  for h in
    select f.id, f.property_type, f.bedrooms, f.building_id from flats f
     where (f.owner_id = p_user and not (f.tenant_id is not null and f.tenant_id <> p_user and f.tenant_until > now()))
        or (f.tenant_id = p_user and f.tenant_until > now())
  loop
        amt := coalesce((r -> 'homes' ->> home_tier(h.property_type, h.bedrooms))::bigint, 0);
    if amt > 0 then
      parts := parts || jsonb_build_object('id', 'home:' || h.id, 'icon', '🏠', 'label', 'Service charge and DEWA: ' || initcap(replace(h.building_id, '-', ' ')), 'amount', amt);
      total := total + amt;
    end if;
  end loop;
  select coalesce(sum(price), 0) into car_value from owned_cars where user_id = p_user and not coalesce(is_stolen, false);
  amt := round(car_value / 1000.0 * (r ->> 'carPerThousand')::numeric);
  if amt > 0 then
    parts := parts || jsonb_build_object('id', 'cars', 'icon', '🚗', 'label', 'Car insurance, Salik, parking and upkeep', 'amount', amt);
    total := total + amt;
  end if;
  select count(*) into kids from children where p_user in (mother_id, father_id) and born_at is not null;
  if kids > 0 then
    amt := kids * (r ->> 'child')::bigint;
    parts := parts || jsonb_build_object('id', 'children', 'icon', '🍼', 'label', kids || case when kids = 1 then ' child' else ' children' end || ': nappies, food and school', 'amount', amt);
    total := total + amt;
  end if;
  return jsonb_build_object('parts', parts, 'total', total);
end $$;
revoke all on function public.bill_for(uuid) from public, anon, authenticated;

/** Today's bills (once a day I play, from my second day), and anything owed paid as soon as I can. */
create or replace function public.pay_daily_bills() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid(); today date := (now() at time zone 'Asia/Dubai')::date; b jsonb; bal bigint; due bigint; pay bigint;
  left_ bigint; x bigint; row_ record; fresh boolean := false; joined timestamptz;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select balance, created_at into bal, joined from profiles where id = me for update;
  if joined > now() - interval '1 day' then
    return jsonb_build_object('day', today, 'new', true, 'total', 0, 'paid', 0, 'owed', 0, 'parts', '[]'::jsonb);
  end if;
  if not exists (select 1 from daily_bills where user_id = me and day = today) then
    b := bill_for(me);
    insert into daily_bills (user_id, day, total, parts) values (me, today, (b ->> 'total')::bigint, b -> 'parts');
    fresh := true;
  end if;
  -- Pay what's owed, oldest first, as far as the wallet goes.
  select coalesce(sum(total - paid), 0) into due from daily_bills where user_id = me and paid < total;
  pay := least(due, greatest(bal, 0));
  if pay > 0 then
    perform coin_move(me, -pay, 'spend', 'Daily bills', 'bills:' || today);
    left_ := pay;
    for row_ in select day, total, paid from daily_bills where user_id = me and paid < total order by day loop
      exit when left_ <= 0;
      x := least(left_, row_.total - row_.paid);
      update daily_bills set paid = paid + x where user_id = me and day = row_.day;
      left_ := left_ - x;
    end loop;
  end if;
  select to_jsonb(d) - 'user_id' - 'created_at' into b from daily_bills d where user_id = me and day = today;
  return b || jsonb_build_object(
    'fresh', fresh, 'charged', pay,
    'owed', (select coalesce(sum(total - paid), 0) from daily_bills where user_id = me and paid < total));
end $$;
revoke all on function public.pay_daily_bills() from public, anon;
grant execute on function public.pay_daily_bills() to authenticated;

/** My bills for the last two weeks, newest first. */
create or replace function public.my_bills() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'days', coalesce((select jsonb_agg(to_jsonb(d) - 'user_id' - 'created_at' order by d.day desc) from (select * from daily_bills where user_id = auth.uid() and day > (now() at time zone 'Asia/Dubai')::date - 14) d), '[]'::jsonb),
    'owed', (select coalesce(sum(total - paid), 0) from daily_bills where user_id = auth.uid() and paid < total),
    'next', bill_for(auth.uid()))
$$;
revoke all on function public.my_bills() from public, anon;
grant execute on function public.my_bills() to authenticated;
