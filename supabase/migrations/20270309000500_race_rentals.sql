-- Rented cars race at the Dubai Autodrome too (owner, 2026-12-09: any player can rent a car and drive it on the road
-- or at the Autodrome). A rented car is passed as minus its rental id (my_race_cars lists it that way); its entry
-- keeps the car's model in race_entries.rental_car (no owned car). Your own cars work as before.

alter table public.race_entries add column if not exists rental_car text;
alter table public.race_entries drop constraint if exists race_entries_ride_check;
alter table public.race_entries add constraint race_entries_ride_check
  check (owned_car_id is not null or mount is not null or sold_car is not null or rental_car is not null);

/** The model of p_user's current rental if p_car is minus its id, else null. */
create or replace function public.race_rental(p_user uuid, p_car bigint) returns text
language sql stable security definer set search_path = public as $$
  select r.car from car_rentals r
   where p_car < 0 and r.id = -p_car and r.user_id = p_user and r.returned_at is null and r.ends_at > now()
$$;
revoke all on function public.race_rental(uuid, bigint) from public, anon, authenticated;

/** Cars I can race: my own (not stolen or impounded), then my current rental (id = minus the rental's id). */
create or replace function public.my_race_cars() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'car', c.car, 'plate', c.plate, 'color', c.color,
           'tune', jsonb_build_object('engine', c.tune_engine, 'turbo', c.tune_turbo, 'tyres', c.tune_tyres)) order by c.price desc nulls last)
    from owned_cars c where c.user_id = auth.uid() and race_car_ok(auth.uid(), c.id)), '[]'::jsonb)
  || coalesce((select jsonb_agg(jsonb_build_object('id', -r.id, 'car', r.car, 'plate', 'RENTAL', 'color', null, 'tune', null, 'rental', true))
    from car_rentals r where r.user_id = auth.uid() and r.returned_at is null and r.ends_at > now()), '[]'::jsonb)
$$;
grant execute on function public.my_race_cars() to authenticated;

CREATE OR REPLACE FUNCTION public.create_race(p_car bigint, p_laps integer DEFAULT 3, p_fee bigint DEFAULT 0, p_mode text DEFAULT 'winner'::text, p_track text DEFAULT 'grand-prix'::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare me uuid := auth.uid(); c text; rid bigint; rented text := race_rental(me, p_car);
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if rented is null and not race_car_ok(me, p_car) then raise exception 'no_car'; end if;
  if not (race_entry_rules() -> 'fees') @> to_jsonb(coalesce(p_fee, 0)) then raise exception 'bad_fee'; end if;
  if coalesce(p_mode, 'winner') not in ('winner', 'top3') then raise exception 'bad_mode'; end if;
  if not (race_sport_rules() -> 'car' -> 'tracks') ? coalesce(p_track, 'grand-prix') then raise exception 'bad_track'; end if;
  perform race_close_my_lobbies(me);
  loop
    c := upper(substr(encode(gen_random_bytes(4), 'hex'), 1, 6));
    exit when not exists (select 1 from races where code = c);
  end loop;
  insert into races (code, host_id, laps, entry_fee, prize_mode, pot, track, sport)
    values (c, me, greatest(1, least(coalesce(p_laps, 3), 5)), coalesce(p_fee, 0), coalesce(p_mode, 'winner'), coalesce(p_fee, 0), coalesce(p_track, 'grand-prix'), 'car')
    returning id into rid;
  insert into race_entries (race_id, user_id, owned_car_id, rental_car, fee_paid)
    values (rid, me, case when rented is null then p_car end, rented, coalesce(p_fee, 0));
  if coalesce(p_fee, 0) > 0 then perform coin_move(me, -p_fee, 'spend', 'Dubai Autodrome: entry fee', 'race:' || rid || ':' || me || ':fee'); end if;
  return c;
end $function$;

CREATE OR REPLACE FUNCTION public.join_race(p_code text, p_car bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare me uuid := auth.uid(); r races; host text; rented text := race_rental(me, p_car);
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into r from races where code = upper(p_code) for update;
  if r.id is null then raise exception 'no_race'; end if;
  if r.sport <> 'car' then raise exception 'wrong_sport'; end if;
  if r.status <> 'lobby' then raise exception 'race_started'; end if;
  if rented is null and not race_car_ok(me, p_car) then raise exception 'no_car'; end if;
  if exists (select 1 from race_entries where race_id = r.id and user_id = me) then
    update race_entries set owned_car_id = case when rented is null then p_car end, rental_car = rented where race_id = r.id and user_id = me;
    return;
  end if;
  if (select count(*) from race_entries where race_id = r.id) >= r.max_racers then raise exception 'race_full'; end if;
  insert into race_entries (race_id, user_id, owned_car_id, rental_car, fee_paid)
    values (r.id, me, case when rented is null then p_car end, rented, r.entry_fee);
  update races set pot = pot + r.entry_fee where id = r.id;
  if r.entry_fee > 0 then
    select username into host from profiles where id = r.host_id;
    perform coin_move(me, -r.entry_fee, 'spend', 'Dubai Autodrome: entry fee for @' || coalesce(host, 'a host') || '''s race', 'race:' || r.id || ':' || me || ':fee');
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.race_feed(p_race bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r races; w race_entries; car text; n int;
begin
  select * into r from races where id = p_race;
  select * into w from race_entries where race_id = p_race and place = 1 order by finish_ms, joined_at limit 1;
  if w.user_id is null then return; end if;
  select count(*) into n from race_entries where race_id = p_race and place = 1;
  select c.car into car from owned_cars c where c.id = w.owned_car_id;
  car := coalesce(car, w.rental_car, w.sold_car);
  perform feed_post(w.user_id, 'race',
    jsonb_build_object('code', r.code, 'laps', r.laps, 'track', r.track, 'sport', r.sport, 'mount', w.mount,
      'racers', (select count(*) from race_entries where race_id = r.id), 'car', car,
      'ms', w.finish_ms, 'prize', coalesce(w.prize, 0), 'pot', r.pot, 'mode', r.prize_mode, 'deadHeat', n),
    null, 'race:' || r.id);
end $function$;

CREATE OR REPLACE FUNCTION public.race_view(p_code text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object('code', r.code, 'hostId', r.host_id, 'host', h.username, 'laps', r.laps, 'max', r.max_racers,
           'status', r.status, 'startsAt', r.starts_at, 'now', now(), 'track', r.track, 'sport', r.sport,
           'entryFee', r.entry_fee, 'prizeMode', r.prize_mode, 'pot', r.pot, 'split', race_entry_rules() -> 'split',
           'racers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'look', p.citizen -> 'look',
                                 'car', coalesce(c.car, e.rental_car, e.sold_car, ''), 'mount', e.mount, 'color', c.color, 'plate', case when e.rental_car is not null then 'RENTAL' else c.plate end, 'finishMs', e.finish_ms, 'place', e.place, 'prize', e.prize,
                                 'tune', case when c.id is not null then jsonb_build_object('engine', c.tune_engine, 'turbo', c.tune_turbo, 'tyres', c.tune_tyres) end) order by e.joined_at)
                               from race_entries e join profiles p on p.id = e.user_id left join owned_cars c on c.id = e.owned_car_id
                              where e.race_id = r.id), '[]'::jsonb))
    from races r join profiles h on h.id = r.host_id
   where r.code = upper(p_code)
$function$;
