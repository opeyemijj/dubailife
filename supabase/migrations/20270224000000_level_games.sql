-- Levels and money for the games. Every game keeps its own level, best stars, lives and boosters (level_progress):
-- a failed level costs a life, one comes back every regenMinutes (or refill them all with AED), boosters are used up
-- (bought with AED when you have none), a failed level can be continued for AED, and every chest.every levels a chest
-- pays AED and one of each booster. Puzzle games (Traffic Jam, Gold Souk Match) run through lg_start / lg_finish:
-- a paid level costs an entry, a win pays the level's reward by stars, every mistake costs money (crashes, wasted
-- moves) and a lost level loses its entry. Karak Rush keeps its own shifts: a paid shift now costs stock up front,
-- burnt food and customers who walk out cost money, and a failed day costs a life. Losses never take more than you
-- have. Config: engagement.json → levelGames, karakRush.money / boosters / continueSeconds.

create table if not exists public.level_progress (
  user_id uuid not null references public.profiles (id) on delete cascade,
  game text not null,
  level int not null default 1,
  stars jsonb not null default '{}'::jsonb,
  lives int not null default 5,
  lives_at timestamptz not null default now(),
  boosters jsonb not null default '{}'::jsonb,
  chests int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, game)
);
alter table public.level_progress enable row level security;
drop policy if exists "see own progress" on public.level_progress;
create policy "see own progress" on public.level_progress for select using (user_id = auth.uid());

create table if not exists public.level_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  game text not null,
  level int not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  paid boolean not null default false,
  stake bigint not null default 0,
  boosters jsonb not null default '[]'::jsonb,
  continues int not null default 0,
  won boolean,
  stars int,
  mistakes int,
  net bigint
);
create index if not exists level_runs_user on public.level_runs (user_id, game, started_at desc);
alter table public.level_runs enable row level security;
drop policy if exists "see own runs" on public.level_runs;
create policy "see own runs" on public.level_runs for select using (user_id = auth.uid());

alter table public.cafe_shifts add column if not exists paid_run boolean;
alter table public.cafe_shifts add column if not exists stake bigint not null default 0;
alter table public.cafe_shifts add column if not exists extra int not null default 0;
alter table public.cafe_shifts add column if not exists continues int not null default 0;
alter table public.cafe_shifts add column if not exists boosters jsonb not null default '[]'::jsonb;
alter table public.cafe_shifts add column if not exists waste int;
alter table public.cafe_shifts add column if not exists fines int;
alter table public.cafe_shifts add column if not exists net bigint;

create or replace function public.lg_cfg() returns jsonb language sql stable set search_path = public as $$ select engagement() -> 'levelGames' $$;
create or replace function public.lg_game(p_game text) returns jsonb language sql stable set search_path = public as $$ select engagement() -> 'levelGames' -> 'games' -> p_game $$;
create or replace function public.lg_catalog(p_game text) returns jsonb language sql stable set search_path = public as $$
  select case when p_game = 'karak' then engagement() -> 'karakRush' -> 'boosters' else engagement() -> 'levelGames' -> 'games' -> p_game -> 'boosters' end
$$;
create or replace function public.lg_name(p_game text) returns text language sql stable set search_path = public as $$
  select case when p_game = 'karak' then 'Karak Rush' else coalesce(engagement() -> 'levelGames' -> 'games' -> p_game ->> 'name', p_game) end
$$;
/** base + perLevel × level, from a {base, perLevel} pair. */
create or replace function public.lg_amount(p jsonb, p_level int) returns bigint language sql immutable as $$
  select ((p ->> 'base')::bigint + (p ->> 'perLevel')::bigint * greatest(1, p_level))
$$;

/** Your progress in a game, with the lives that have come back since. Locks the row. */
create or replace function public.lg_row(p_user uuid, p_game text) returns public.level_progress
language plpgsql security definer set search_path = public as $$
declare r level_progress; mx int := (lg_cfg() -> 'lives' ->> 'max')::int; rg numeric := (lg_cfg() -> 'lives' ->> 'regenMinutes')::numeric * 60; n int;
begin
  insert into level_progress (user_id, game, lives) values (p_user, p_game, mx) on conflict do nothing;
  select * into r from level_progress where user_id = p_user and game = p_game for update;
  if r.lives < mx then
    n := floor(extract(epoch from now() - r.lives_at) / rg)::int;
    if n > 0 then
      r.lives := least(mx, r.lives + n);
      r.lives_at := case when r.lives >= mx then now() else r.lives_at + make_interval(secs => n * rg) end;
      update level_progress set lives = r.lives, lives_at = r.lives_at where user_id = p_user and game = p_game;
    end if;
  end if;
  return r;
end $$;
revoke all on function public.lg_row(uuid, text) from public, anon, authenticated;

create or replace function public.lg_lives(r public.level_progress) returns jsonb
language plpgsql stable set search_path = public as $$
declare mx int := (lg_cfg() -> 'lives' ->> 'max')::int;
begin
  return jsonb_build_object('lives', r.lives, 'max', mx,
    'nextAt', case when r.lives < mx then r.lives_at + make_interval(secs => (lg_cfg() -> 'lives' ->> 'regenMinutes')::numeric * 60) end);
end $$;

create or replace function public.lg_lose_life(p_user uuid, p_game text) returns void
language plpgsql security definer set search_path = public as $$
declare r level_progress := lg_row(p_user, p_game);
begin
  update level_progress set lives = greatest(0, lives - 1),
         lives_at = case when r.lives >= (lg_cfg() -> 'lives' ->> 'max')::int then now() else lives_at end, updated_at = now()
   where user_id = p_user and game = p_game;
end $$;
revoke all on function public.lg_lose_life(uuid, text) from public, anon, authenticated;

/** Takes a loss from someone's money: never more than they have. Returns what was taken. */
create or replace function public.lg_take(p_user uuid, p_amount bigint, p_reason text, p_ref text) returns bigint
language plpgsql security definer set search_path = public as $$
declare bal bigint; a bigint;
begin
  select balance into bal from profiles where id = p_user;
  a := least(greatest(coalesce(p_amount, 0), 0), greatest(coalesce(bal, 0), 0));
  if a > 0 then perform gem_move(p_user, -a, 'game_loss', p_reason, p_ref); end if;
  return a;
end $$;
revoke all on function public.lg_take(uuid, bigint, text, text) from public, anon, authenticated;

/** The boosters you take into a level: one you own is used up, otherwise it's bought with AED. Returns their ids. */
create or replace function public.lg_take_boosters(p_user uuid, p_game text, p_ids text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b jsonb; bid text; owned int; used jsonb := '[]'::jsonb;
begin
  for bid in select distinct x from unnest(coalesce(p_ids, '{}')) x loop
    select x into b from jsonb_array_elements(lg_catalog(p_game)) x where x ->> 'id' = bid;
    if b is null then continue; end if;
    select coalesce((boosters ->> bid)::int, 0) into owned from level_progress where user_id = p_user and game = p_game;
    if owned > 0 then
      update level_progress set boosters = boosters || jsonb_build_object(bid, owned - 1) where user_id = p_user and game = p_game;
    else
      perform gem_move(p_user, -(b ->> 'aed')::bigint, 'game_booster', lg_name(p_game) || ': ' || (b ->> 'name'), null);
    end if;
    used := used || to_jsonb(bid);
  end loop;
  return used;
end $$;
revoke all on function public.lg_take_boosters(uuid, text, text[]) from public, anon, authenticated;

/** Every chest.every levels: a chest of AED and one of each booster (once per chest). */
create or replace function public.lg_chest(p_user uuid, p_game text, p_beaten int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare ev int := (lg_cfg() -> 'chest' ->> 'every')::int; aed bigint := (lg_cfg() -> 'chest' ->> 'aed')::bigint; r level_progress; add jsonb := '{}'::jsonb; b jsonb;
begin
  if p_beaten < ev or p_beaten % ev <> 0 then return null; end if;
  select * into r from level_progress where user_id = p_user and game = p_game for update;
  if r.chests >= p_beaten / ev then return null; end if;
  for b in select x from jsonb_array_elements(lg_catalog(p_game)) x loop
    add := add || jsonb_build_object(b ->> 'id', coalesce((r.boosters ->> (b ->> 'id'))::int, 0) + 1);
  end loop;
  update level_progress set chests = p_beaten / ev, boosters = boosters || add where user_id = p_user and game = p_game;
  perform gem_move(p_user, aed, 'grant', lg_name(p_game) || ': chest for level ' || p_beaten, 'lg:chest:' || p_game || ':' || p_beaten);
  return jsonb_build_object('aed', aed, 'level', p_beaten, 'boosters', (select jsonb_agg(x ->> 'id') from jsonb_array_elements(lg_catalog(p_game)) x));
end $$;
revoke all on function public.lg_chest(uuid, text, int) from public, anon, authenticated;

create or replace function public.lg_paid_today(p_user uuid, p_game text) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from level_runs where user_id = p_user and game = p_game and paid and public.life_day(started_at) = public.life_day(now())
$$;
revoke all on function public.lg_paid_today(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- what players call

create or replace function public.lg_state(p_game text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g jsonb := lg_game(p_game); r level_progress;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is null and p_game <> 'karak' then raise exception 'unknown_game'; end if;
  r := lg_row(me, p_game);
  return jsonb_build_object('level', r.level, 'stars', r.stars, 'boosters', r.boosters, 'chests', r.chests,
    'balance', gem_total(me), 'paidToday', lg_paid_today(me, p_game), 'dailyPaid', coalesce((g ->> 'dailyPaid')::int, 0)) || lg_lives(r);
end $$;
grant execute on function public.lg_state(text) to authenticated;

/** Buy all your lives back. */
create or replace function public.lg_refill(p_game text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); r level_progress; mx int := (lg_cfg() -> 'lives' ->> 'max')::int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if lg_game(p_game) is null and p_game <> 'karak' then raise exception 'unknown_game'; end if;
  r := lg_row(me, p_game);
  if r.lives >= mx then return lg_lives(r); end if;
  perform gem_move(me, -(lg_cfg() -> 'lives' ->> 'refillAed')::bigint, 'game_lives', lg_name(p_game) || ': lives refilled', null);
  update level_progress set lives = mx, lives_at = now() where user_id = me and game = p_game returning * into r;
  return lg_lives(r);
end $$;
grant execute on function public.lg_refill(text) to authenticated;

/** Start a level (yours, or one you've beaten). A paid level takes its entry; boosters are used or bought. */
create or replace function public.lg_start(p_game text, p_level int, p_boosters text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); g jsonb := lg_game(p_game); r level_progress; lvl int; v_paid boolean; v_stake bigint := 0; used jsonb; rid bigint; o level_runs;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if g is null then raise exception 'unknown_game'; end if;
  -- A level left open (the app closed mid-level) counts as lost.
  for o in select * from level_runs where user_id = me and game = p_game and ended_at is null for update loop
    update level_runs set ended_at = now(), won = false, stars = 0, mistakes = 0, net = -stake where id = o.id;
    perform lg_lose_life(me, p_game);
  end loop;
  r := lg_row(me, p_game);
  if r.lives <= 0 then raise exception 'no_lives'; end if;
  lvl := greatest(1, least(coalesce(p_level, r.level), r.level));
  v_paid := lg_paid_today(me, p_game) < (g ->> 'dailyPaid')::int;
  if v_paid then
    v_stake := lg_amount(g -> 'entry', lvl);
    perform gem_move(me, -v_stake, 'game_entry', lg_name(p_game) || ': level ' || lvl, null);
  end if;
  used := lg_take_boosters(me, p_game, p_boosters);
  insert into level_runs (user_id, game, level, paid, stake, boosters) values (me, p_game, lvl, v_paid, v_stake, used) returning id into rid;
  return jsonb_build_object('run', rid, 'level', lvl, 'paid', v_paid, 'stake', v_stake, 'boosters', used,
    'reward', lg_amount(g -> 'reward', lvl), 'mistake', lg_amount(g -> 'mistake', lvl), 'replay', lvl < r.level);
end $$;
grant execute on function public.lg_start(text, int, text[]) to authenticated;

/** Keep going after running out: more moves (continues.moves), for the next price in continues.aed. */
create or replace function public.lg_continue(p_run bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s level_runs; price bigint;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from level_runs where id = p_run and user_id = me for update;
  if s.id is null or s.ended_at is not null then raise exception 'no_run'; end if;
  price := (lg_cfg() -> 'continues' -> 'aed' ->> s.continues)::bigint;
  if price is null then raise exception 'no_more_continues'; end if;
  perform gem_move(me, -price, 'game_continue', lg_name(s.game) || ': continue on level ' || s.level, null);
  update level_runs set continues = continues + 1 where id = s.id;
  return jsonb_build_object('continues', s.continues + 1, 'moves', (lg_cfg() -> 'continues' ->> 'moves')::int, 'paid', price,
    'next', (lg_cfg() -> 'continues' -> 'aed' ->> (s.continues + 1))::bigint);
end $$;
grant execute on function public.lg_continue(bigint) to authenticated;

/** A level ends. Won: the reward by stars (less for a replay), less the mistakes. Lost: a life, and the mistakes cost. */
create or replace function public.lg_finish(p_run bigint, p_won boolean, p_stars int, p_mistakes int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s level_runs; g jsonb; r level_progress; st int := 0; rew bigint; fine bigint := 0; pay bigint := 0; took bigint := 0;
        mult numeric; nxt boolean := false; chest jsonb; v_won boolean := coalesce(p_won, false); m int := greatest(0, least(coalesce(p_mistakes, 0), 500));
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from level_runs where id = p_run and user_id = me for update;
  if s.id is null or s.ended_at is not null then raise exception 'no_run'; end if;
  g := lg_game(s.game);
  if v_won and extract(epoch from now() - s.started_at) < (g ->> 'minSeconds')::numeric then raise exception 'too_short'; end if;
  r := lg_row(me, s.game);
  rew := lg_amount(g -> 'reward', s.level);
  if s.paid and not (s.boosters ?| array['insurance', 'rollcage']) then fine := least(rew, lg_amount(g -> 'mistake', s.level) * m); end if;
  if v_won then
    st := least(3, greatest(1, coalesce(p_stars, 1)));
    if s.paid then
      mult := (g -> 'starsX' ->> (st - 1))::numeric * case when s.level < r.level then (g ->> 'replayX')::numeric else 1 end;
      pay := round(rew * mult)::bigint;
    end if;
    update level_progress set stars = stars || jsonb_build_object(s.level::text, greatest(st, coalesce((stars ->> s.level::text)::int, 0))),
           level = case when s.level = level then level + 1 else level end, updated_at = now()
     where user_id = me and game = s.game;
    nxt := s.level = r.level;
    if nxt then chest := lg_chest(me, s.game, s.level); end if;
  else
    perform lg_lose_life(me, s.game);
  end if;
  -- What you're paid is the reward less the mistakes; if the mistakes cost more, the rest is taken.
  if pay - fine > 0 then perform gem_move(me, pay - fine, 'grant', lg_name(s.game) || ': level ' || s.level, 'lg:run:' || s.id);
  elsif fine - pay > 0 then took := lg_take(me, fine - pay, lg_name(s.game) || ': mistakes on level ' || s.level, 'lg:loss:' || s.id); end if;
  update level_runs set ended_at = now(), won = v_won, stars = st, mistakes = m,
         net = greatest(pay - fine, 0) - took - stake where id = s.id;
  r := lg_row(me, s.game);
  return jsonb_build_object('won', v_won, 'stars', st, 'reward', pay, 'fines', fine, 'taken', took, 'stake', s.stake, 'paid', s.paid,
    'net', greatest(pay - fine, 0) - took - s.stake, 'level', s.level, 'nextLevel', nxt, 'chest', chest, 'balance', gem_total(me)) || lg_lives(r);
end $$;
grant execute on function public.lg_finish(bigint, boolean, int, int) to authenticated;

-- ---------------------------------------------------------------- Karak Rush: stock, waste, fines, lives, boosters

create or replace function public.karak_paid_today(p_user uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from cafe_shifts where user_id = p_user and coalesce(paid_run, coalesce(paid, 0) > 0) and public.life_day(started_at) = public.life_day(now())
$$;
revoke all on function public.karak_paid_today(uuid) from public, anon, authenticated;

/** The stock a paid shift on this day costs. */
create or replace function public.karak_stock(p_day int) returns bigint language sql stable set search_path = public as $$
  select ceil(public.rush_target(p_day) * (rush_cfg() -> 'money' ->> 'stockPct')::numeric / 100)::bigint * (rush_cfg() ->> 'aedPerCoin')::bigint
$$;

create or replace function public.karak_state() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; r level_progress;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  r := lg_row(me, 'karak');
  return jsonb_build_object('day', c.day, 'upgrades', c.upgrades, 'best', c.best, 'stars', c.stars, 'scene', c.scene,
    'target', public.rush_target(c.day), 'balance', public.gem_total(me), 'stock', karak_stock(c.day),
    'paidToday', karak_paid_today(me), 'dailyPaid', (rush_cfg() ->> 'dailyPaidShifts')::int,
    'boosters', r.boosters, 'chests', r.chests) || lg_lives(r);
end $$;
grant execute on function public.karak_state() to authenticated;

drop function if exists public.karak_start();
create or replace function public.karak_start(p_boosters text[] default '{}') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); c cafe_state; sid bigint; r level_progress; paid boolean; stock bigint := 0; used jsonb; extra int := 0; o cafe_shifts;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  c := public.cafe_row(me);
  -- A shift left open (the tab closed) is dropped; a paid one keeps its stock, and costs a life.
  for o in select * from cafe_shifts where user_id = me and ended_at is null for update loop
    update cafe_shifts set ended_at = now(), served = 0, coins = 0, stars = 0, paid = 0, net = -stake where id = o.id;
    if o.paid_run then perform lg_lose_life(me, 'karak'); end if;
  end loop;
  r := lg_row(me, 'karak');
  if r.lives <= 0 then raise exception 'no_lives'; end if;
  paid := karak_paid_today(me) < (rush_cfg() ->> 'dailyPaidShifts')::int;
  if paid then
    stock := karak_stock(c.day);
    perform gem_move(me, -stock, 'karak_stock', 'Karak Rush: stock for day ' || c.day, null);
  end if;
  used := lg_take_boosters(me, 'karak', p_boosters);
  if used ? 'overtime' then
    extra := coalesce((select (x ->> 'seconds')::int from jsonb_array_elements(rush_cfg() -> 'boosters') x where x ->> 'id' = 'overtime'), 0);
  end if;
  insert into cafe_shifts (user_id, day, paid_run, stake, boosters, extra) values (me, c.day, paid, stock, used, extra) returning id into sid;
  return jsonb_build_object('shift', sid, 'day', c.day, 'target', public.rush_target(c.day), 'upgrades', c.upgrades,
    'paid', paid, 'stock', stock, 'boosters', used, 'extra', extra);
end $$;
grant execute on function public.karak_start(text[]) to authenticated;

/** Overtime after the clock runs out: continueSeconds more, for the next price in levelGames.continues.aed. */
create or replace function public.karak_continue(p_shift bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); s cafe_shifts; price bigint; secs int := (rush_cfg() ->> 'continueSeconds')::int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from cafe_shifts where id = p_shift and user_id = me for update;
  if s.id is null or s.ended_at is not null then raise exception 'no_shift'; end if;
  price := (lg_cfg() -> 'continues' -> 'aed' ->> s.continues)::bigint;
  if price is null then raise exception 'no_more_continues'; end if;
  perform gem_move(me, -price, 'game_continue', 'Karak Rush: overtime on day ' || s.day, null);
  update cafe_shifts set continues = continues + 1, extra = extra + secs where id = s.id;
  return jsonb_build_object('continues', s.continues + 1, 'seconds', secs, 'paid', price, 'next', (lg_cfg() -> 'continues' -> 'aed' ->> (s.continues + 1))::bigint);
end $$;
grant execute on function public.karak_continue(bigint) to authenticated;

drop function if exists public.karak_end(bigint, int, int, int);
create or replace function public.karak_end(p_shift bigint, p_served int, p_coins int, p_stars int, p_waste int default 0, p_fines int default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cfg jsonb := rush_cfg(); s cafe_shifts; c cafe_state; el numeric; n_served int; n_coins int; st int; t int; len numeric;
        is_paid boolean; aed bigint := 0; per bigint := (cfg ->> 'aedPerCoin')::bigint; takings bigint := 0; cost bigint := 0; took bigint := 0;
        w int := greatest(0, least(coalesce(p_waste, 0), 5000)); f int := greatest(0, least(coalesce(p_fines, 0), 5000));
        up boolean := false; pack boolean := false; chest jsonb; r level_progress;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  select * into s from cafe_shifts where id = p_shift and user_id = me for update;
  if s.id is null or s.ended_at is not null then raise exception 'no_shift'; end if;
  el := extract(epoch from now() - s.started_at);
  if el < (cfg ->> 'minSeconds')::numeric then raise exception 'too_short'; end if;
  len := (cfg ->> 'shiftSeconds')::numeric + s.extra;
  n_served := greatest(0, least(coalesce(p_served, 0), floor(least(el, len + 20) / (cfg ->> 'secondsPerServe')::numeric)::int));
  t := public.rush_target(s.day);
  -- No more than a little over a perfect shift: maxTargetX times the day's target (longer with overtime).
  n_coins := greatest(0, least(coalesce(p_coins, 0), n_served * (cfg ->> 'maxCoinsPerOrder')::int,
             ceil(t * (cfg ->> 'maxTargetX')::numeric * len / (cfg ->> 'shiftSeconds')::numeric)::int));
  st := least(greatest(0, coalesce(p_stars, 0)), case when n_coins >= 2 * t then 3 when n_coins * 2 >= 3 * t then 2 when n_coins >= t then 1 else 0 end);
  is_paid := coalesce(s.paid_run, karak_paid_today(me) < (cfg ->> 'dailyPaidShifts')::int);
  if is_paid then
    takings := n_coins::bigint * per;
    -- Older shifts (started before stock) had no waste or fines.
    if s.paid_run is not null then cost := (w + f)::bigint * per; end if;
    aed := greatest(0, takings - cost);
    if cost > takings then took := lg_take(me, least(cost - takings, s.stake * (cfg -> 'money' ->> 'maxLossX')::numeric)::bigint, 'Karak Rush: waste and walk-outs on day ' || s.day, 'cafe:loss:' || s.id); end if;
  end if;
  update cafe_shifts set ended_at = now(), served = n_served, coins = n_coins, stars = st, paid = aed, waste = w, fines = f,
         net = aed - took - s.stake where id = s.id;
  if aed > 0 then perform coin_move(me, aed, 'grant', 'Karak Rush: day ' || s.day, 'cafe:shift:' || s.id); end if;
  -- Each order counts like a café order (tournaments, races and events count these).
  for i in 1 .. n_served loop perform public.season_xp_add(me, 5, 'cafe:s' || s.id || ':' || i); end loop;
  c := public.cafe_row(me);
  up := st >= 1 and s.day = c.day;
  update cafe_state set orders_done = orders_done + n_served, stars = stars + st, day = day + case when up then 1 else 0 end,
         best = best || jsonb_build_object(s.day::text, greatest(coalesce((best ->> s.day::text)::int, 0), n_coins)), updated_at = now()
   where user_id = me;
  if st >= 1 then perform public.grant_sticker_packs(me, 1); pack := public.album_active(); end if;
  if st = 0 then perform lg_lose_life(me, 'karak'); end if;
  if up then perform lg_row(me, 'karak'); chest := lg_chest(me, 'karak', s.day); end if;
  r := lg_row(me, 'karak');
  return jsonb_build_object('served', n_served, 'coins', n_coins, 'stars', st, 'aed', aed, 'day', s.day, 'nextDay', up, 'pack', pack,
    'paidOut', aed > 0, 'paid', is_paid, 'takings', takings, 'waste', w::bigint * per, 'fines', f::bigint * per, 'taken', took,
    'stock', s.stake, 'net', aed - took - s.stake, 'chest', chest, 'balance', gem_total(me)) || lg_lives(r);
end $$;
grant execute on function public.karak_end(bigint, int, int, int, int, int) to authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). One reward, game AED: every amount here is game AED, including keys still named \"gems\" (kept so the server's functions didn't all change; Gems were retired 2026-11-30 and converted at AED 10,000 each). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); AED bought with real money doesn't count on Richest (G-5).","starter":{"name":"Starter Pack","priceAed":4.99,"gems":3000000,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":800000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":800000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":800000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":2200000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":2200000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":2200000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":4800000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":4800000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":12000000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":15000000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":600000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":600000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":600000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":2000000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":2000000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":4500000,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":4500000,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":10000000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":10000000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":900000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":900000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":2400000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":2400000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":5200000,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":5200000,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":13000000,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":13000000,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":1000000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":2600000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":2600000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":2600000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":2600000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":5600000,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":5600000,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":14000000,"availability":"rotation","look":{"color":"#d4af37"}},"emote:shop:applause":{"name":"Applause","rarity":"common","gems":800000,"availability":"always","look":{"clip":"clap","fx":"👏"}},"emote:shop:salute":{"name":"Salute","rarity":"common","gems":800000,"availability":"always","look":{"clip":"wave","fx":"🫡"}},"emote:shop:hearts":{"name":"Hearts","rarity":"rare","gems":2500000,"availability":"rotation","look":{"clip":"wave","fx":"💖"}},"emote:shop:dabke":{"name":"Dabke","rarity":"rare","gems":2500000,"availability":"rotation","look":{"clip":"dance","fx":"🪘"}},"emote:shop:toast":{"name":"Mocktail toast","rarity":"rare","gems":2500000,"availability":"rotation","look":{"clip":"wave","fx":"🥤"}},"emote:shop:khaleeji":{"name":"Khaleeji hair dance","rarity":"epic","gems":5000000,"availability":"rotation","look":{"clip":"dance","fx":"💃"}},"emote:shop:fireworks":{"name":"Fireworks","rarity":"epic","gems":5000000,"availability":"rotation","look":{"clip":"clap","fx":"🎆"}},"emote:shop:moneyrain":{"name":"Make it rain","rarity":"legendary","gems":12000000,"availability":"rotation","look":{"clip":"clap","fx":"💸"}},"title:s2:bargain":{"name":"Bargain Hunter","rarity":"common","gems":0,"availability":"season","season":"s2"},"title:s2:shopper":{"name":"Festival Shopper","rarity":"rare","gems":0,"availability":"season","season":"s2"},"title:s2:royalty":{"name":"Mall Royalty","rarity":"epic","gems":0,"availability":"season","season":"s2"},"title:s2:legend":{"name":"Festival Legend","rarity":"legendary","gems":0,"availability":"season","season":"s2"},"tag:s2:lights":{"name":"Festival Lights tag","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#f472b6,#facc15)","fg":"#3b0764"}},"tag:s2:shopper":{"name":"Big Shopper tag","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#7c3aed,#db2777)","fg":"#ffffff"}},"tag:s2:gold":{"name":"Festival Gold tag","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#fef08a,#f59e0b,#be185d)","fg":"#3b0764","shine":true}},"frame:s2:confetti":{"name":"Confetti frame","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"color":"#ec4899"}},"frame:s2:lantern":{"name":"Lantern frame","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#f59e0b"}},"frame:s2:fireworks":{"name":"Festival Fireworks frame","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"color":"#a855f7","shine":true}},"emote:s2:bags":{"name":"Shopping spree","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🛍️"}},"emote:s2:confetti":{"name":"Confetti pop","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"clip":"clap","fx":"🎊"}},"emote:s2:spin":{"name":"Fireworks spin","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🎇"}},"paint:s2:magenta":{"name":"Festival Magenta paint","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#c026d3"}},"frame:album:a1":{"name":"Album Master frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#22d3ee","shine":true}},"badge:live:nd-2026":{"name":"National Day 2026 badge","rarity":"epic","gems":0,"availability":"reward"},"badge:live:ny-2027":{"name":"New Year 2027 badge","rarity":"epic","gems":0,"availability":"reward"},"frame:ltd:falcon":{"name":"Golden Falcon frame","rarity":"legendary","gems":20000000,"availability":"limited","supply":100,"look":{"color":"#eab308","shine":true}},"tag:ltd:founder":{"name":"Founders tag","rarity":"legendary","gems":15000000,"availability":"limited","supply":250,"look":{"bg":"linear-gradient(90deg,#0f172a,#334155,#eab308)","fg":"#fde68a","shine":true}},"paint:ltd:goldchrome":{"name":"Gold Chrome paint","rarity":"legendary","gems":30000000,"availability":"limited","supply":50,"look":{"color":"#e6be8a"}},"emote:ltd:yacht":{"name":"Yacht wave","rarity":"legendary","gems":18000000,"availability":"limited","supply":150,"look":{"clip":"wave","fx":"🛥️"}},"badge:ref:1":{"name":"First Invite badge","rarity":"rare","gems":0,"availability":"reward"},"frame:ref:3":{"name":"Connector frame","rarity":"epic","gems":0,"availability":"reward","look":{"color":"#25d366"}},"title:ref:10":{"name":"City Connector","rarity":"epic","gems":0,"availability":"reward"},"tag:ref:25":{"name":"Dubai Ambassador tag","rarity":"legendary","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#065f46,#25d366,#facc15)","fg":"#ffffff","shine":true}},"title:build:dubai":{"name":"Builder of Dubai","rarity":"epic","gems":0,"availability":"reward"},"title:build:abu-dhabi":{"name":"Builder of Abu Dhabi","rarity":"epic","gems":0,"availability":"reward"},"title:build:doha":{"name":"Builder of Doha","rarity":"epic","gems":0,"availability":"reward"},"badge:ny:sky-2027":{"name":"Sky Maker 2027 badge","rarity":"legendary","gems":0,"availability":"reward"}},"dailyLogin":{"cycle":[{"aed":1050000,"xp":15},{"aed":1500000,"xp":15},{"aed":2100000,"xp":15},{"aed":2500000,"xp":15},{"aed":3150000,"xp":15},{"aed":4000000,"xp":15},{"aed":5400000,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"item":"tag:shop:streak-30","aed":1000000},"60":{"item":"title:shop:devoted","aed":2000000},"100":{"item":"frame:shop:century","aed":5000000}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":150000,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":200000,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":150000,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":200000,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":100000,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":150000,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":100000,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":150000,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":100000,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":150000,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":200000,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":100000,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":200000,"xp":60},{"id":"cafe","label":"Play 3 Karak Rush shifts","icon":"☕","target":3,"gems":250000,"xp":60,"game":true,"href":"/cafe?play=1"},{"id":"burj","label":"Build 25 floors in Build the Burj","icon":"🏗️","target":25,"gems":250000,"xp":60,"game":true,"href":"/landmarks"},{"id":"souk","label":"Strike a deal with a Souk merchant","icon":"🕌","target":1,"gems":200000,"xp":60,"game":true,"href":"/souk"},{"id":"lamps","label":"Find 5 lamps in the Souk","icon":"🪔","target":5,"gems":200000,"xp":60,"game":true,"href":"/souk"},{"id":"sneak","label":"Sneak into a friend's party","icon":"🥷","target":1,"gems":250000,"xp":60,"game":true,"href":"/profile"}],"_note":"7 quests a week, the same for everyone: gamesPerWeek of them from the quests marked game (the 3D games), the rest from the others. Progress is counted from what really happened (weekly_count); href is where the Go button takes you.","gamesPerWeek":2},"seasonPass":{"s2":{"tiers":100,"xpPerTier":60,"passGems":9500000,"skipGems":1500000,"maxSkips":25,"free":[{"tier":3,"gems":50000},{"tier":6,"aed":100000},{"tier":9,"gems":50000},{"tier":12,"aed":100000},{"tier":15,"item":"title:s2:bargain"},{"tier":18,"gems":50000},{"tier":21,"aed":100000},{"tier":24,"gems":50000},{"tier":27,"aed":100000},{"tier":30,"item":"tag:s2:lights"},{"tier":33,"gems":50000},{"tier":36,"aed":100000},{"tier":39,"gems":50000},{"tier":42,"aed":100000},{"tier":45,"item":"frame:s2:confetti"},{"tier":48,"gems":50000},{"tier":51,"aed":100000},{"tier":54,"gems":50000},{"tier":57,"aed":100000},{"tier":60,"item":"emote:s2:bags"},{"tier":63,"gems":50000},{"tier":66,"aed":100000},{"tier":69,"gems":50000},{"tier":72,"aed":100000},{"tier":75,"item":"title:s2:shopper"},{"tier":78,"gems":50000},{"tier":81,"aed":100000},{"tier":84,"gems":50000},{"tier":87,"aed":100000},{"tier":90,"item":"emote:shop:applause"},{"tier":93,"gems":50000},{"tier":96,"aed":100000},{"tier":99,"gems":50000}],"premium":[{"tier":1,"aed":150000},{"tier":2,"aed":150000},{"tier":3,"gems":200000},{"tier":4,"aed":150000},{"tier":5,"gems":500000},{"tier":6,"gems":200000},{"tier":7,"aed":150000},{"tier":8,"aed":150000},{"tier":9,"gems":200000},{"tier":10,"item":"frame:s2:lantern"},{"tier":11,"aed":150000},{"tier":12,"gems":200000},{"tier":13,"aed":150000},{"tier":14,"aed":150000},{"tier":15,"gems":500000},{"tier":16,"aed":150000},{"tier":17,"aed":150000},{"tier":18,"gems":200000},{"tier":19,"aed":150000},{"tier":20,"item":"title:s2:royalty"},{"tier":21,"gems":200000},{"tier":22,"aed":150000},{"tier":23,"aed":150000},{"tier":24,"gems":200000},{"tier":25,"gems":500000},{"tier":26,"aed":150000},{"tier":27,"gems":200000},{"tier":28,"aed":150000},{"tier":29,"aed":150000},{"tier":30,"item":"emote:s2:confetti"},{"tier":31,"aed":150000},{"tier":32,"aed":150000},{"tier":33,"gems":200000},{"tier":34,"aed":150000},{"tier":35,"gems":500000},{"tier":36,"gems":200000},{"tier":37,"aed":150000},{"tier":38,"aed":150000},{"tier":39,"gems":200000},{"tier":40,"item":"tag:s2:shopper"},{"tier":41,"aed":150000},{"tier":42,"gems":200000},{"tier":43,"aed":150000},{"tier":44,"aed":150000},{"tier":45,"gems":500000},{"tier":46,"aed":150000},{"tier":47,"aed":150000},{"tier":48,"gems":200000},{"tier":49,"aed":150000},{"tier":50,"item":"paint:s2:magenta"},{"tier":51,"gems":200000},{"tier":52,"aed":150000},{"tier":53,"aed":150000},{"tier":54,"gems":200000},{"tier":55,"gems":500000},{"tier":56,"aed":150000},{"tier":57,"gems":200000},{"tier":58,"aed":150000},{"tier":59,"aed":150000},{"tier":60,"item":"emote:s2:spin"},{"tier":61,"aed":150000},{"tier":62,"aed":150000},{"tier":63,"gems":200000},{"tier":64,"aed":150000},{"tier":65,"gems":500000},{"tier":66,"gems":200000},{"tier":67,"aed":150000},{"tier":68,"aed":150000},{"tier":69,"gems":200000},{"tier":70,"item":"title:s2:legend"},{"tier":71,"aed":150000},{"tier":72,"gems":200000},{"tier":73,"aed":150000},{"tier":74,"aed":150000},{"tier":75,"gems":500000},{"tier":76,"aed":150000},{"tier":77,"aed":150000},{"tier":78,"gems":200000},{"tier":79,"aed":150000},{"tier":80,"item":"tag:s2:gold"},{"tier":81,"gems":200000},{"tier":82,"aed":150000},{"tier":83,"aed":150000},{"tier":84,"gems":200000},{"tier":85,"gems":500000},{"tier":86,"aed":150000},{"tier":87,"gems":200000},{"tier":88,"aed":150000},{"tier":89,"aed":150000},{"tier":90,"item":"emote:shop:khaleeji"},{"tier":91,"aed":150000},{"tier":92,"aed":150000},{"tier":93,"gems":200000},{"tier":94,"aed":150000},{"tier":95,"gems":500000},{"tier":96,"gems":200000},{"tier":97,"aed":150000},{"tier":98,"aed":150000},{"tier":99,"gems":200000},{"tier":100,"item":"frame:s2:fireworks"}]}},"gifting":{"friendsOnly":true,"noteMax":80},"energy":{"cap":50,"overfillCap":200,"regenMinutes":6,"start":50},"album":{"id":"a1","name":"Dubai Life Album · Season 2","starts":"2026-11-30T00:00:00Z","ends":"2027-02-08T05:00:00Z","packSize":4,"starWeights":{"1":60,"2":25,"3":10,"4":4,"5":1},"goldTradeWindows":[["2026-12-19T05:00:00Z","2026-12-21T19:00:00Z"],["2027-01-23T05:00:00Z","2027-01-25T19:00:00Z"]],"sendsPerDay":10,"packsFrom":{"login":1,"weeklyQuest":1,"cafeOrdersEvery":3,"firstHelpOfDay":1},"setReward":{"gems":150000,"aed":0},"albumReward":{"gems":2000000,"item":"frame:album:a1"},"sets":[{"id":"landmarks","name":"Landmarks","icon":"🏙️","stickers":[{"id":"landmarks-1","name":"Dubai Fountain","stars":1},{"id":"landmarks-2","name":"Jumeirah Mosque","stars":1},{"id":"landmarks-3","name":"Al Fahidi wind towers","stars":1},{"id":"landmarks-4","name":"Dubai Frame","stars":1},{"id":"landmarks-5","name":"Ain Dubai","stars":2},{"id":"landmarks-6","name":"Atlantis The Palm","stars":2},{"id":"landmarks-7","name":"Museum of the Future","stars":3},{"id":"landmarks-8","name":"Burj Al Arab","stars":4},{"id":"landmarks-9","name":"Burj Khalifa","stars":5}]},{"id":"cars","name":"Cars","icon":"🏎️","stickers":[{"id":"cars-1","name":"Classic 4x4","stars":1},{"id":"cars-2","name":"Convertible","stars":1},{"id":"cars-3","name":"Dune buggy","stars":1},{"id":"cars-4","name":"Luxury SUV","stars":1},{"id":"cars-5","name":"Limousine","stars":2},{"id":"cars-6","name":"Rally car","stars":2},{"id":"cars-7","name":"Electric hypercar","stars":3},{"id":"cars-8","name":"Police supercar","stars":4},{"id":"cars-9","name":"Gold sports car","stars":5}]},{"id":"travel","name":"Travel","icon":"✈️","stickers":[{"id":"travel-1","name":"Boarding pass","stars":1},{"id":"travel-2","name":"Passport stamp","stars":1},{"id":"travel-3","name":"Window seat","stars":1},{"id":"travel-4","name":"Baggage belt","stars":1},{"id":"travel-5","name":"Duty free bag","stars":2},{"id":"travel-6","name":"Control tower","stars":2},{"id":"travel-7","name":"Airport lounge","stars":3},{"id":"travel-8","name":"Jumbo jet","stars":4},{"id":"travel-9","name":"First class suite","stars":5}]},{"id":"souks","name":"Souks","icon":"🧺","stickers":[{"id":"souks-1","name":"Spice Souk","stars":1},{"id":"souks-2","name":"Textile Souk","stars":1},{"id":"souks-3","name":"Lanterns","stars":1},{"id":"souks-4","name":"Saffron","stars":1},{"id":"souks-5","name":"Abra ride","stars":2},{"id":"souks-6","name":"Perfume Souk","stars":2},{"id":"souks-7","name":"Carpet seller","stars":3},{"id":"souks-8","name":"Dhow","stars":4},{"id":"souks-9","name":"Gold Souk","stars":5}]},{"id":"desert","name":"Desert","icon":"🐪","stickers":[{"id":"desert-1","name":"Dunes","stars":1},{"id":"desert-2","name":"Henna","stars":1},{"id":"desert-3","name":"Sandboarding","stars":1},{"id":"desert-4","name":"Desert camp","stars":1},{"id":"desert-5","name":"Camel","stars":2},{"id":"desert-6","name":"Desert rose","stars":2},{"id":"desert-7","name":"Oryx","stars":3},{"id":"desert-8","name":"Stargazing","stars":4},{"id":"desert-9","name":"Falcon","stars":5}]},{"id":"nights","name":"Night life","icon":"🪩","stickers":[{"id":"nights-1","name":"Neon sign","stars":1},{"id":"nights-2","name":"Mocktail","stars":1},{"id":"nights-3","name":"Late-night shawarma","stars":1},{"id":"nights-4","name":"Karaoke","stars":1},{"id":"nights-5","name":"Dance floor","stars":2},{"id":"nights-6","name":"DJ booth","stars":2},{"id":"nights-7","name":"Laser show","stars":3},{"id":"nights-8","name":"VIP table","stars":4},{"id":"nights-9","name":"Rooftop lounge","stars":5}]},{"id":"food","name":"Food","icon":"🍢","stickers":[{"id":"food-1","name":"Karak","stars":1},{"id":"food-2","name":"Dates","stars":1},{"id":"food-3","name":"Manakish","stars":1},{"id":"food-4","name":"Shawarma","stars":1},{"id":"food-5","name":"Luqaimat","stars":2},{"id":"food-6","name":"Biryani","stars":2},{"id":"food-7","name":"Machboos","stars":3},{"id":"food-8","name":"Kunafa","stars":4},{"id":"food-9","name":"Camel milk ice cream","stars":5}]},{"id":"family","name":"Families","icon":"👨‍👩‍👧","stickers":[{"id":"family-1","name":"School run","stars":1},{"id":"family-2","name":"Family picnic","stars":1},{"id":"family-3","name":"Family car","stars":1},{"id":"family-4","name":"Birthday cake","stars":1},{"id":"family-5","name":"Eid gifts","stars":2},{"id":"family-6","name":"Grandma's majlis","stars":2},{"id":"family-7","name":"New baby","stars":3},{"id":"family-8","name":"Twins","stars":4},{"id":"family-9","name":"Wedding","stars":5}]},{"id":"beach","name":"Beach","icon":"🏖️","stickers":[{"id":"beach-1","name":"Seashell","stars":1},{"id":"beach-2","name":"Sandcastle","stars":1},{"id":"beach-3","name":"Paddle board","stars":1},{"id":"beach-4","name":"Lifeguard tower","stars":1},{"id":"beach-5","name":"Kite Beach","stars":2},{"id":"beach-6","name":"Jet ski","stars":2},{"id":"beach-7","name":"Beach club","stars":3},{"id":"beach-8","name":"JBR beach","stars":4},{"id":"beach-9","name":"Sunset","stars":5}]},{"id":"festival","name":"Shopping Festival","icon":"🛍️","stickers":[{"id":"festival-1","name":"Shopping bags","stars":1},{"id":"festival-2","name":"Sale sign","stars":1},{"id":"festival-3","name":"Gift wrap","stars":1},{"id":"festival-4","name":"Sneakers","stars":1},{"id":"festival-5","name":"Perfume","stars":2},{"id":"festival-6","name":"Mall fountain","stars":2},{"id":"festival-7","name":"Festival lights","stars":3},{"id":"festival-8","name":"Designer bag","stars":4},{"id":"festival-9","name":"Gold necklace","stars":5}]},{"id":"sports","name":"Sports","icon":"⚽","stickers":[{"id":"sports-1","name":"Gym","stars":1},{"id":"sports-2","name":"Padel","stars":1},{"id":"sports-3","name":"Football","stars":1},{"id":"sports-4","name":"Cricket","stars":1},{"id":"sports-5","name":"Golf","stars":2},{"id":"sports-6","name":"Marathon","stars":2},{"id":"sports-7","name":"Boxing","stars":3},{"id":"sports-8","name":"Horse racing","stars":4},{"id":"sports-9","name":"Camel racing","stars":5}]},{"id":"abudhabi","name":"Abu Dhabi","icon":"🕌","stickers":[{"id":"abudhabi-1","name":"Corniche","stars":1},{"id":"abudhabi-2","name":"Mangroves","stars":1},{"id":"abudhabi-3","name":"Saadiyat beach","stars":1},{"id":"abudhabi-4","name":"Theme park","stars":1},{"id":"abudhabi-5","name":"Falcon hospital","stars":2},{"id":"abudhabi-6","name":"Yas track","stars":2},{"id":"abudhabi-7","name":"Qasr Al Watan","stars":3},{"id":"abudhabi-8","name":"Louvre dome","stars":4},{"id":"abudhabi-9","name":"Grand Mosque","stars":5}]},{"id":"doha","name":"Doha","icon":"🇶🇦","stickers":[{"id":"doha-1","name":"Corniche walk","stars":1},{"id":"doha-2","name":"Dhow harbour","stars":1},{"id":"doha-3","name":"Katara","stars":1},{"id":"doha-4","name":"Stadium","stars":1},{"id":"doha-5","name":"Desert sea","stars":2},{"id":"doha-6","name":"The Pearl","stars":2},{"id":"doha-7","name":"Doha skyline","stars":3},{"id":"doha-8","name":"Souq Waqif","stars":4},{"id":"doha-9","name":"Museum of Islamic Art","stars":5}]},{"id":"homes","name":"Homes","icon":"🏡","stickers":[{"id":"homes-1","name":"House keys","stars":1},{"id":"homes-2","name":"Studio flat","stars":1},{"id":"homes-3","name":"Balcony view","stars":1},{"id":"homes-4","name":"Majlis","stars":1},{"id":"homes-5","name":"Smart home","stars":2},{"id":"homes-6","name":"Pool","stars":2},{"id":"homes-7","name":"Villa","stars":3},{"id":"homes-8","name":"Penthouse","stars":4},{"id":"homes-9","name":"Mansion","stars":5}]},{"id":"careers","name":"Careers","icon":"💼","stickers":[{"id":"careers-1","name":"Barista","stars":1},{"id":"careers-2","name":"Office tower","stars":1},{"id":"careers-3","name":"Chef","stars":1},{"id":"careers-4","name":"Real estate agent","stars":1},{"id":"careers-5","name":"Doctor","stars":2},{"id":"careers-6","name":"Lawyer","stars":2},{"id":"careers-7","name":"Tech startup","stars":3},{"id":"careers-8","name":"Pilot","stars":4},{"id":"careers-9","name":"Influencer","stars":5}]},{"id":"learning","name":"Learning","icon":"🎓","stickers":[{"id":"learning-1","name":"Book","stars":1},{"id":"learning-2","name":"Library","stars":1},{"id":"learning-3","name":"Arabic lesson","stars":1},{"id":"learning-4","name":"Coding class","stars":1},{"id":"learning-5","name":"Science lab","stars":2},{"id":"learning-6","name":"Driving licence","stars":2},{"id":"learning-7","name":"Diploma","stars":3},{"id":"learning-8","name":"Graduation cap","stars":4},{"id":"learning-9","name":"Scholarship","stars":5}]},{"id":"love","name":"Love","icon":"💞","stickers":[{"id":"love-1","name":"Roses","stars":1},{"id":"love-2","name":"Love letter","stars":1},{"id":"love-3","name":"First date","stars":1},{"id":"love-4","name":"Dinner for two","stars":1},{"id":"love-5","name":"Dance","stars":2},{"id":"love-6","name":"Engagement party","stars":2},{"id":"love-7","name":"Proposal ring","stars":3},{"id":"love-8","name":"Honeymoon","stars":4},{"id":"love-9","name":"Anniversary","stars":5}]},{"id":"money","name":"Money","icon":"💰","stickers":[{"id":"money-1","name":"Wallet","stars":1},{"id":"money-2","name":"Bank card","stars":1},{"id":"money-3","name":"Savings jar","stars":1},{"id":"money-4","name":"Payday","stars":1},{"id":"money-5","name":"Piggy bank","stars":2},{"id":"money-6","name":"Stock chart","stars":2},{"id":"money-7","name":"Cash drop","stars":3},{"id":"money-8","name":"Gold bar","stars":4},{"id":"money-9","name":"Diamond","stars":5}]},{"id":"seasons","name":"Seasons","icon":"🌙","stickers":[{"id":"seasons-1","name":"Fog morning","stars":1},{"id":"seasons-2","name":"Rain day","stars":1},{"id":"seasons-3","name":"Winter breeze","stars":1},{"id":"seasons-4","name":"Summer heat","stars":1},{"id":"seasons-5","name":"Diwali lights","stars":2},{"id":"seasons-6","name":"Ramadan lantern","stars":2},{"id":"seasons-7","name":"Eid moon","stars":3},{"id":"seasons-8","name":"National Day flag","stars":4},{"id":"seasons-9","name":"New Year fireworks","stars":5}]},{"id":"legends","name":"Legends","icon":"👑","stickers":[{"id":"legends-1","name":"City star","stars":1},{"id":"legends-2","name":"Party legend","stars":1},{"id":"legends-3","name":"Big giver","stars":1},{"id":"legends-4","name":"Marathon medal","stars":1},{"id":"legends-5","name":"Champion belt","stars":2},{"id":"legends-6","name":"Richest trophy","stars":2},{"id":"legends-7","name":"Top user crown","stars":3},{"id":"legends-8","name":"Golden visa","stars":4},{"id":"legends-9","name":"Dubai Life legend","stars":5}]}]},"help":{"energyPerHelp":5,"helpsPerRequest":3,"requestEveryHours":8,"helperGems":20000,"helperDailyCap":5},"crash":{"pctOfCash":2,"maxAed":20000,"perTargetPerDay":1,"receivedPerDay":3,"shieldCap":3,"shieldEveryHours":24,"friendsOnly":true,"sneak":{"_note":"The 3D sneak-in game (src/components/crash3d/SneakIn.tsx): guards = baseGuards + the friend's shields (max maxGuards); the server needs at least minSeconds for a run and pays favorAed per party favour picked up (at most maxFavors).","baseGuards":2,"maxGuards":5,"seconds":90,"minSeconds":6,"favorAed":2000,"maxFavors":6,"attemptsPerTargetPerDay":1}},"cafe":{"board":{"cols":7,"rows":9},"chains":{"drinks":{"name":"Drinks","generator":"Tea kettle","items":["Tea leaves","Cup of tea","Karak","Saffron karak","Karak flask","Karak tray","Tea set","Golden tea service"],"icons":["🌿","🍵","☕","🧡","🫖","🍶","🫖✨","🏆"]},"bakery":{"name":"Bakery","generator":"Oven","items":["Flour","Dough","Khubz","Manakish","Cheese manakish","Zaatar platter","Bakery basket","Festival bread tower"],"icons":["🌾","🥣","🫓","🍕","🧀","🍽️","🧺","🗼"]},"sweets":{"name":"Sweets","generator":"Sweet stand","items":["Dates","Date pair","Luqaimat","Kunafa slice","Kunafa tray","Baklava box","Sweets platter","Royal sweets tower"],"icons":["🌴","🟤","🍩","🍰","🥮","🎁","🍬","👑"]}},"generatorCharges":12,"rechargeMinutes":30,"skipGemsPer10Min":10000,"freeSlots":6,"maxSlots":12,"slotGems":300000,"orderAedPerTap":20000,"orderStarsByLevel":[1,1,1,1,2,2,3,3],"energyCheckPct":80,"piggy":{"gemsPerOrder":20000,"cap":3000000,"priceAed":9.99,"minToBreak":600000},"bubble":{"gemsPerLevel":50000,"fromLevel":4},"scenes":[1,1,1,1,2,1,1,2,2,3,1,1,2,1,2,2,2,2,3,3],"renovation":[{"id":"floor","name":"Floor","cost":2,"options":["Sandstone tiles","Marble","Patterned mosaic"]},{"id":"counter","name":"Counter","cost":2,"options":["Wooden counter","Brass counter","Turquoise tiles"]},{"id":"lights","name":"Lights","cost":3,"options":["Lanterns","Neon sign","Crystal chandelier"]},{"id":"seating","name":"Seating","cost":3,"options":["Floor cushions","Cafe stools","Velvet sofas"]},{"id":"sign","name":"Sign","cost":3,"options":["Hand-painted sign","Gold letters","Neon script"]},{"id":"plants","name":"Plants","cost":2,"options":["Date palms","Jasmine","Desert succulents"]},{"id":"terrace","name":"Terrace","cost":4,"options":["Creek view deck","Rooftop terrace","Garden courtyard"]}]},"vip":{"monthlyGems":3000000,"storeDiscountPct":10},"crews":{"maxMembers":30,"nameMax":24,"createAed":100000,"chatMax":300,"badges":["🦅","🐪","🌴","🏙️","💎","🔥","⚡","👑","🌙","⭐","🏎️","🛥️"],"warPrizes":[1000000,600000,400000],"build":{"names":["Beach club","Desert camp","Rooftop lounge","Dhow restaurant"],"milestones":[{"energy":100,"gems":100000},{"energy":300,"gems":200000},{"energy":600,"gems":300000},{"energy":1000,"gems":500000}]}},"tournaments":[{"id":"t20261205","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-05T05:00:00Z","ends":"2026-12-06T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20261212","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2026-12-12T05:00:00Z","ends":"2026-12-13T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20261219","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2026-12-19T05:00:00Z","ends":"2026-12-20T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20261226","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2026-12-26T05:00:00Z","ends":"2026-12-27T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20270102","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-02T05:00:00Z","ends":"2027-01-03T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20270109","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-09T05:00:00Z","ends":"2027-01-10T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20270116","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-01-16T05:00:00Z","ends":"2027-01-17T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20270123","name":"Arcade weekend","goal":"Play the most arcade games","metric":"games","starts":"2027-01-23T05:00:00Z","ends":"2027-01-24T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20270130","name":"Frequent flyer","goal":"Take the most flights","metric":"flights","starts":"2027-01-30T05:00:00Z","ends":"2027-01-31T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]},{"id":"t20270206","name":"Karak Café rush","goal":"Serve the most café orders","metric":"cafe","starts":"2027-02-06T05:00:00Z","ends":"2027-02-07T05:00:00Z","bracket":50,"prizes":[1000000,600000,400000,150000,150000,150000,150000,150000,150000,150000]}],"boosts":[{"id":"cafe-evening","label":"Double café rewards","kind":"cafe","x":2,"days":[1,3,5],"hourGst":20,"minutes":30}],"liveEvents":[{"id":"nd-2026","name":"National Day air show","fx":"🇦🇪","starts":"2026-12-02T14:00:00Z","ends":"2026-12-02T17:00:00Z","gems":250000,"item":"badge:live:nd-2026"},{"id":"ny-2027","name":"New Year fireworks","fx":"🎆","starts":"2026-12-31T19:30:00Z","ends":"2026-12-31T21:30:00Z","gems":500000,"item":"badge:live:ny-2027"}],"market":{"feePct":30,"holdHours":24,"minPrice":100000,"maxPrice":1000000000,"tradeable":["always","rotation","limited","ugc"]},"creators":{"sharePct":5},"ugc":{"tagPriceGems":3000000,"creatorPct":10,"maxPending":3,"nameMax":24},"landmarks":{"stages":[{"floors":8,"gems":100000},{"floors":12,"gems":150000},{"floors":16,"gems":200000},{"floors":20,"gems":300000},{"floors":25,"gems":500000}],"cities":[{"id":"dubai","name":"Dubai","title":"title:build:dubai","landmarks":[{"id":"burj","name":"Burj Khalifa","icon":"🏙️","look":{"color":"#cbd5e1","glass":"#7dd3fc","w":3.2}},{"id":"frame","name":"Dubai Frame","icon":"🖼️","look":{"color":"#eab308","glass":"#fde68a","w":3}},{"id":"future","name":"Museum of the Future","icon":"🔮","look":{"color":"#e5e7eb","glass":"#a5b4fc","w":3.4}}]},{"id":"abu-dhabi","name":"Abu Dhabi","title":"title:build:abu-dhabi","landmarks":[{"id":"mosque","name":"Grand Mosque","icon":"🕌","look":{"color":"#f8fafc","glass":"#fef3c7","w":3.4}},{"id":"louvre","name":"Louvre dome","icon":"🏛️","look":{"color":"#94a3b8","glass":"#e0f2fe","w":3.6}}]},{"id":"doha","name":"Doha","title":"title:build:doha","landmarks":[{"id":"mia","name":"Museum of Islamic Art","icon":"🏺","look":{"color":"#f5f5f4","glass":"#d6d3d1","w":3.2}},{"id":"souq","name":"Souq Waqif","icon":"🏮","look":{"color":"#d6b77a","glass":"#fbbf24","w":3}}]}],"_note":"Build the Burj (src/components/tower3d/BuildTower.tsx): each landmark is built in stages; a stage is passed by stacking at least `floors` floors in one run, and pays `gems` (game AED). Runs are checked on the server (secondsPerFloor bounds how many floors a run's length allows). Every floor also counts toward your crew's weekly build.","secondsPerFloor":0.55,"perfectAed":5000},"homeLikes":{"perOwnerPerWeek":1},"comeback":{"awayDays":7,"gems":500000},"referralLadder":[{"n":1,"gems":200000,"item":"badge:ref:1"},{"n":3,"gems":500000,"item":"frame:ref:3"},{"n":10,"gems":1500000,"item":"title:ref:10"},{"n":25,"gems":4000000,"item":"tag:ref:25"}],"outfits":{"freeSlots":5,"maxSlots":10,"slotGems":400000,"nameMax":20},"cafeRace":{"size":5,"target":10,"hours":24,"fillMinutes":60,"prizes":[600000,300000,150000]},"cafeEvents":[{"id":"dsf-kitchen","name":"Shopping Festival kitchen","icon":"🛍️","starts":"2026-12-14T05:00:00Z","ends":"2026-12-24T05:00:00Z","milestones":[{"orders":5,"gems":100000},{"orders":15,"gems":250000},{"orders":30,"gems":400000},{"orders":50,"item":"emote:s2:confetti"}]},{"id":"winter-karak","name":"Winter karak week","icon":"❄️","starts":"2027-01-11T05:00:00Z","ends":"2027-01-18T05:00:00Z","milestones":[{"orders":5,"gems":100000},{"orders":15,"gems":250000},{"orders":30,"gems":400000},{"orders":50,"gems":800000}]}],"push":{"engagementPerDay":3,"quietFrom":23,"quietTo":8},"privateParty":{"gems":500000},"karakRush":{"_note":"The 3D café game (src/components/cafe3d/KarakRush.tsx). Coins are earned in a shift and paid out as game AED (aedPerCoin); the server checks a shift's length and how many orders could fit in it.","shiftSeconds":150,"minSeconds":40,"secondsPerServe":5,"aedPerCoin":1000,"maxCoinsPerOrder":90,"dailyPaidShifts":20,"menu":{"karak":{"name":"Karak","icon":"☕","coins":10,"from":1},"luqaimat":{"name":"Luqaimat","icon":"🍩","coins":12,"from":1},"manakish":{"name":"Manakish","icon":"🍕","coins":15,"from":2},"saffron":{"name":"Saffron karak","icon":"🧡","coins":22,"from":3},"kunafa":{"name":"Kunafa","icon":"🧀","coins":28,"from":4}},"stations":{"kettle":3,"sweets":3,"oven":4,"saffron":1,"burnAfter":10},"days":{"spawnStart":8.5,"spawnStep":0.5,"spawnMin":3.5,"patienceStart":32,"patienceStep":1.2,"patienceMin":18,"twoItemsFrom":3,"targetStart":110,"targetStep":35},"comboSeconds":4,"comboBonus":3,"upgrades":[{"id":"stoves","name":"Faster stoves","icon":"🔥","about":"Everything cooks 15% faster a level.","costs":[2000000,6000000,15000000]},{"id":"patience","name":"Comfy seats","icon":"🛋️","about":"Customers wait 15% longer a level.","costs":[1500000,5000000,12000000]},{"id":"tray","name":"Serving tray","icon":"🍽️","about":"Carry 3 things instead of 2.","costs":[4000000]},{"id":"decor","name":"Nicer décor","icon":"🪴","about":"Tips 20% bigger a level.","costs":[2500000,8000000,20000000]}],"maxTargetX":2.5,"money":{"_note":"A paid shift costs stock up front (stockPct of the day's target, in coins × aedPerCoin). Burnt food wastes wastePct of the dish; a customer who walks out is a fine of walkoutPct of their order. What you take minus waste and fines is paid at the end; a shift that loses more than its takings is charged (at most maxLossX × the stock on top of it). Practice shifts (after the day's paid shifts) cost and pay nothing.","stockPct":25,"wastePct":30,"walkoutPct":50,"maxLossX":2},"continueSeconds":30,"boosters":[{"id":"prebrew","name":"Pre-brewed","icon":"🫖","about":"Start with a karak ready on the kettle and luqaimat on the stand.","aed":30000},{"id":"calm","name":"Calm crowd","icon":"😌","about":"Customers wait 30% longer this shift.","aed":40000},{"id":"overtime","name":"Overtime","icon":"⏱️","about":"20 more seconds on the clock.","aed":50000,"seconds":20}]},"newYear":{"_note":"The New Year Sky Show (src/components/newyear3d/SkyShow.tsx, /newyear): a 3D fireworks game over the Burj, open from opens to closes. Tap each rocket as its ring closes; a show lasts seconds, the first paidShowsPerDay a day pay aedPerPoint per point (at most maxAedPerShow). The server refuses runs shorter than minSeconds and caps score and bursts by time. Every burst fills the shared Sky Meter; when it passes a tier, everyone who played a show collects it. At midnight the liveEvent (liveEvents) is collected on the same page. wishes are the lanterns players send up.","id":"ny-2027","name":"New Year Sky Show","opens":"2026-12-24T00:00:00Z","closes":"2027-01-01T20:00:00Z","midnight":"2026-12-31T20:00:00Z","liveEvent":"ny-2027","seconds":60,"minSeconds":20,"paidShowsPerDay":5,"aedPerPoint":40,"maxAedPerShow":150000,"pointsPerSecond":300,"burstsPerSecond":3.5,"points":{"good":10,"perfect":25,"goldX":3,"lantern":50,"comboStep":5,"maxMult":4},"tiers":[{"bursts":5000,"aed":250000},{"bursts":15000,"aed":500000},{"bursts":30000,"aed":1000000},{"bursts":60000,"aed":2000000,"item":"badge:ny:sky-2027"}],"wishes":[{"id":"money","icon":"💰","label":"More money"},{"id":"love","icon":"❤️","label":"Love"},{"id":"health","icon":"🌿","label":"Good health"},{"id":"travel","icon":"✈️","label":"Travel"},{"id":"home","icon":"🏡","label":"A new home"},{"id":"family","icon":"👨‍👩‍👧","label":"Family"},{"id":"success","icon":"🚀","label":"Success"},{"id":"peace","icon":"🕊️","label":"Peace"}]},"soukGame":{"_note":"The walkable 3D Souk (src/components/souk3d/SoukWalk.tsx, /souk). Players walk a market alley: player listings sit on the stalls; three merchants (game characters, labelled as merchants) each sell one Store item a day that you do not own yet, picked from pool availabilities and their kinds. Haggling (souk_haggle_*): they ask askMarkup x the Store price and will secretly go as low as floorMin..floorMax x it. An offer at or above their counter is a deal; within closeEnoughPct of it they accept; at or above their floor they come down by give of the gap; below floor is too low (1 patience); below lowballPct% of the floor is an insult (2 patience, their price goes up raisePct%). Out of patience, they walk off till tomorrow. One haggle per merchant a day. lamps: hidden lamps in the alley each day, aed each.","askMarkup":1.15,"floorMin":0.6,"floorMax":0.8,"closeEnoughPct":3,"lowballPct":80,"raisePct":5,"pool":["always","rotation"],"merchants":[{"id":"saif","name":"Abu Saif","trade":"Gold, frames and name tags","kinds":["frame","tag"],"patience":4,"give":0.45,"look":"Male_Adult_21"},{"id":"mariam","name":"Umm Mariam","trade":"Spices, titles and emotes","kinds":["title","emote"],"patience":3,"give":0.35,"look":"Female_Adult_06"},{"id":"rashid","name":"Rashid","trade":"Car paints and carpets","kinds":["paint","tag","frame"],"patience":5,"give":0.5,"look":"Male_Adult_19"}],"lamps":{"count":3,"aed":25000},"names":{"dubai":"Gold Souk","abu-dhabi":"Abu Dhabi Souk","doha":"Souq Waqif"}},"levelGames":{"_note":"Levels for the games (src/lib/levelGames.ts, src/components/levelgames/*). Every game keeps its own level, stars, lives and boosters (level_progress). lives: you lose one for a failed level; one comes back every regenMinutes, or refill all for refillAed. continues: after a fail you can keep going (more moves, or more time in Karak Rush), paying these in turn. chest: every `every` levels, AED and one of each booster. Puzzle games (games here): a paid level costs entry (base + perLevel × level), pays reward × starsX[stars-1] when won (replayX of that for a level already beaten), and each mistake costs mistake (base + perLevel × level), at most the level's reward in all; a lost level loses its entry and a life. dailyPaid levels a day pay; the rest are practice (free, unpaid). minSeconds: the server refuses faster finishes. Karak Rush uses lives, boosters, continues and the chest here with its own money rules (karakRush.money).","lives":{"max":5,"regenMinutes":30,"refillAed":60000},"continues":{"aed":[20000,50000,100000],"moves":5},"chest":{"every":10,"aed":200000},"games":{"jam":{"name":"Traffic Jam","icon":"🚗","minSeconds":6,"dailyPaid":40,"entry":{"base":8000,"perLevel":800},"reward":{"base":40000,"perLevel":4000},"mistake":{"base":5000,"perLevel":300},"starsX":[1,1.3,1.7],"replayX":0.25,"boosters":[{"id":"tow","name":"Tow truck","icon":"🛻","about":"Lift any one car out of the jam.","aed":25000},{"id":"moves5","name":"+5 moves","icon":"➕","about":"Start with 5 extra moves.","aed":20000},{"id":"insurance","name":"Insurance","icon":"🛡️","about":"Crashes cost nothing this level.","aed":30000}]},"match":{"name":"Gold Souk Match","icon":"💎","minSeconds":12,"dailyPaid":40,"entry":{"base":10000,"perLevel":1000},"reward":{"base":50000,"perLevel":5000},"mistake":{"base":2000,"perLevel":100},"starsX":[1,1.3,1.7],"replayX":0.25,"boosters":[{"id":"hammer","name":"Hammer","icon":"🔨","about":"Smash any one tile.","aed":25000},{"id":"moves5","name":"+5 moves","icon":"➕","about":"Start with 5 extra moves.","aed":20000},{"id":"bomb","name":"Colour bombs","icon":"💣","about":"Start with 2 colour bombs on the board.","aed":35000}]}}}}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
