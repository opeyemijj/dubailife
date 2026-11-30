-- Engagement Phase 2: Season 2 (Shopping Festival) on a 100-tier pass from config (F-2), bought with Gems or the existing
-- AED checkout, tier skips (F-3), emotes in the store and the pass (F-6), and gifting store items to friends (F-10).
-- Season 1 keeps its 20-level rules unchanged until it ends. Config: src/data/engagement/engagement.json → seasonPass,
-- items, gifting (copied into app_settings at the end).

/** A season's pass from config (null: the season uses the original 20-level rules). */
create or replace function public.season_pass_cfg(p_season text) returns jsonb
language sql stable set search_path = public as $$ select engagement() -> 'seasonPass' -> p_season $$;

create table if not exists public.season_skips (
  user_id uuid not null references public.profiles (id) on delete cascade,
  season_id text not null,
  tiers int not null default 0 check (tiers >= 0),
  primary key (user_id, season_id)
);
alter table public.season_skips enable row level security;
drop policy if exists "see own skips" on public.season_skips;
create policy "see own skips" on public.season_skips for select using (user_id = auth.uid());

-- Season XP: league points, logins and quests, plus skipped tiers on a config season.
create or replace function public.season_xp(p_user uuid, p_season text) returns int
language sql stable security definer set search_path = public as $$
  select (coalesce((select sum(points) from score_events where user_id = p_user and public.season_window(p_season) @> created_at), 0)
        + coalesce((select sum(points) from season_xp_events where user_id = p_user and public.season_window(p_season) @> created_at), 0)
        + coalesce((select tiers from season_skips where user_id = p_user and season_id = p_season), 0)
          * coalesce((public.season_pass_cfg(p_season) ->> 'xpPerTier')::int, 0))::int
$$;

create or replace function public.my_season() returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select public.current_season() id)
  select jsonb_build_object(
    'season', (select id from s),
    'xp', public.season_xp(auth.uid(), (select id from s)),
    'premium', public.has_premium(auth.uid(), (select id from s)),
    'plus', public.is_plus(auth.uid()),
    'plusUntil', (select active_until from plus_members where user_id = auth.uid()),
    'claimed', coalesce((select jsonb_agg(jsonb_build_object('level', level, 'track', track)) from season_claims where user_id = auth.uid() and season_id = (select id from s)), '[]'::jsonb),
    'cosmetics', coalesce((select jsonb_agg(jsonb_build_object('id', item_id, 'equipped', equipped) order by created_at) from player_cosmetics where user_id = auth.uid()), '[]'::jsonb),
    'prices', setting('premium'),
    'pass', public.season_pass_cfg((select id from s)) - 'free' - 'premium',
    'skips', coalesce((select tiers from season_skips where user_id = auth.uid() and season_id = (select id from s)), 0),
    'gems', public.gem_total(auth.uid())
  )
$$;
grant execute on function public.my_season() to authenticated;

/** Collect a level's reward. Config seasons pay Gems, game AED or an item from their tier lists; Season 1 is as before. */
create or replace function public.claim_season_reward(p_level int, p_track text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid text := public.current_season(); r jsonb; cfg jsonb;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if sid is null then raise exception 'no_season'; end if;
  if p_track not in ('free', 'premium') then raise exception 'invalid_track'; end if;
  if p_track = 'premium' and not public.has_premium(me, sid) then raise exception 'needs_premium'; end if;
  cfg := public.season_pass_cfg(sid);
  if cfg is null then
    if public.season_xp(me, sid) < p_level * 150 then raise exception 'level_locked'; end if;
    r := public.season_reward(sid, p_level, p_track);
  else
    if p_level < 1 or p_level > (cfg ->> 'tiers')::int then raise exception 'invalid_level'; end if;
    if public.season_xp(me, sid) < p_level * (cfg ->> 'xpPerTier')::int then raise exception 'level_locked'; end if;
    select x - 'tier' into r from jsonb_array_elements(cfg -> p_track) x where (x ->> 'tier')::int = p_level;
  end if;
  if r is null then raise exception 'invalid_level'; end if;
  insert into season_claims (user_id, season_id, level, track) values (me, sid, p_level, p_track) on conflict do nothing;
  if not found then raise exception 'already_claimed'; end if;
  if r ? 'aed' then
    perform coin_move(me, (r ->> 'aed')::bigint, 'grant', 'Season reward: level ' || p_level, 'season:' || sid || ':' || p_level || ':' || p_track);
    r := jsonb_build_object('aed', earn_scaled((r ->> 'aed')::bigint, 'season:' || sid));
  elsif r ? 'gems' then
    perform public.gem_move(me, (r ->> 'gems')::bigint, 'season', 'Season reward: level ' || p_level, 'season:' || sid || ':' || p_level || ':' || p_track);
  else
    perform public.grant_cosmetic(me, r ->> 'item', 'season:' || sid);
  end if;
  return r;
end $$;
grant execute on function public.claim_season_reward(int, text) to authenticated;

/** The premium track for Gems (the AED checkout still works too). */
create or replace function public.buy_season_pass_gems() returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid text := public.current_season(); cfg jsonb := public.season_pass_cfg(public.current_season());
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if sid is null or cfg is null or cfg ->> 'passGems' is null then raise exception 'no_season'; end if;
  if public.has_premium(me, sid) then raise exception 'already_premium'; end if;
  perform public.gem_move(me, -(cfg ->> 'passGems')::bigint, 'season_pass', 'Season pass · ' || sid, 'pass:' || sid);
  insert into season_passes (user_id, season_id) values (me, sid) on conflict do nothing;
end $$;
grant execute on function public.buy_season_pass_gems() to authenticated;

/** Skip tiers with Gems (up to maxSkips a season, never past the last tier). */
create or replace function public.buy_tier_skips(p_tiers int) returns int
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid text := public.current_season(); cfg jsonb := public.season_pass_cfg(public.current_season()); have int; room int;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if sid is null or cfg is null then raise exception 'no_season'; end if;
  if coalesce(p_tiers, 0) < 1 then raise exception 'invalid_tiers'; end if;
  have := coalesce((select tiers from season_skips where user_id = me and season_id = sid), 0);
  room := least((cfg ->> 'maxSkips')::int - have,
                (cfg ->> 'tiers')::int - public.season_xp(me, sid) / (cfg ->> 'xpPerTier')::int);
  if p_tiers > room then raise exception 'too_many_skips'; end if;
  perform public.gem_move(me, -(p_tiers * (cfg ->> 'skipGems')::bigint), 'season_skip', p_tiers || ' tier skip(s) · ' || sid, null);
  insert into season_skips (user_id, season_id, tiers) values (me, sid, p_tiers)
    on conflict (user_id, season_id) do update set tiers = season_skips.tiers + excluded.tiers;
  return have + p_tiers;
end $$;
grant execute on function public.buy_tier_skips(int) to authenticated;

-- ---------------------------------------------------------------- emotes in the store
-- Emotes are owned items (emote:*); a store item with availability 'season' only comes from its season's pass.

-- ---------------------------------------------------------------- gifting (F-10)

create table if not exists public.store_gifts (
  id bigint generated always as identity primary key,
  from_id uuid not null references public.profiles (id) on delete cascade,
  to_id uuid not null references public.profiles (id) on delete cascade,
  item_id text not null,
  gems int not null,
  note text,
  seen boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists store_gifts_to on public.store_gifts (to_id, seen, id desc);
alter table public.store_gifts enable row level security;
drop policy if exists "see own gifts" on public.store_gifts;
create policy "see own gifts" on public.store_gifts for select using (auth.uid() in (from_id, to_id));

/** Buy a store item for a friend with Gems. It must be on sale now and not already theirs. */
create or replace function public.gift_store_item(p_item text, p_to uuid, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); it jsonb := public.eng_item(p_item); price bigint; av text;
begin
  if me is null then raise exception 'not_signed_in'; end if;
  if it is null then raise exception 'unknown_item'; end if;
  if p_to is null or p_to = me then raise exception 'invalid_recipient'; end if;
  if coalesce((engagement() -> 'gifting' ->> 'friendsOnly')::boolean, true) and public.friend_status(me, p_to) is distinct from 'friends' then raise exception 'friends_only'; end if;
  if public.social_blocked(me, p_to) then raise exception 'invalid_recipient'; end if;
  av := it ->> 'availability';
  if av not in ('always', 'rotation') then raise exception 'not_for_sale'; end if;
  if av = 'rotation' and not (p_item = any (public.daily_shop())) then raise exception 'not_in_shop'; end if;
  if exists (select 1 from player_cosmetics where user_id = p_to and item_id = p_item) then raise exception 'they_own_it'; end if;
  price := (it ->> 'gems')::bigint;
  if coalesce(price, 0) <= 0 then raise exception 'not_for_sale'; end if;
  price := price - price * public.store_discount_pct(me) / 100;
  perform public.gem_move(me, -price, 'gift', 'Gift: ' || (it ->> 'name'), null);
  perform public.grant_cosmetic(p_to, p_item, 'gift:' || me);
  insert into store_gifts (from_id, to_id, item_id, gems, note)
    values (me, p_to, p_item, price, left(nullif(trim(p_note), ''), coalesce((engagement() -> 'gifting' ->> 'noteMax')::int, 80)));
  return jsonb_build_object('gems', public.gem_total(me));
end $$;
grant execute on function public.gift_store_item(text, uuid, text) to authenticated;

/** Gifts I haven't opened yet. */
create or replace function public.my_new_gifts() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'item', g.item_id, 'note', g.note, 'from', p.username, 'at', g.created_at) order by g.id), '[]'::jsonb)
    from store_gifts g join profiles p on p.id = g.from_id where g.to_id = auth.uid() and not g.seen
$$;
grant execute on function public.my_new_gifts() to authenticated;

create or replace function public.open_gifts() returns void
language sql security definer set search_path = public as $$ update store_gifts set seen = true where to_id = auth.uid() and not seen $$;
grant execute on function public.open_gifts() to authenticated;

/** My friends, for choosing who to send a gift to. */
create or replace function public.my_friends_list() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'username', p.username, 'look', p.citizen -> 'look') order by p.username), '[]'::jsonb)
    from friendships f join profiles p on p.id = case when f.user_id = auth.uid() then f.friend_id else f.user_id end
   where f.status = 'accepted' and auth.uid() in (f.user_id, f.friend_id) and p.username is not null
$$;
grant execute on function public.my_friends_list() to authenticated;

-- ---------------------------------------------------------------- config
insert into public.app_settings (key, value) values ('engagement', $eng${"_note":"Engagement & monetisation config (requirements doc: Dubai Life: Engagement & Monetisation Requirements). The server enforces everything here: each migration that changes it upserts this whole file into app_settings 'engagement' (generated by scripts/engagement-sql.mjs) and scripts/check-life-config.mjs checks the newest copy matches. Guardrails: nothing bought with real money is random (G-1); Gems are never cashed out (G-4); bought AED never counts on Richest (G-5).","gemPacks":[{"id":"handful","name":"Handful of Gems","gems":100,"bonus":0,"priceAed":4.99},{"id":"pouch","name":"Pouch of Gems","gems":400,"bonus":20,"priceAed":18.99},{"id":"bag","name":"Bag of Gems","gems":800,"bonus":80,"priceAed":36.99,"tag":"Popular"},{"id":"chest","name":"Chest of Gems","gems":1600,"bonus":250,"priceAed":74.99},{"id":"vault","name":"Vault of Gems","gems":4000,"bonus":800,"priceAed":184.99,"tag":"Best value"}],"firstPurchaseDouble":true,"starter":{"name":"Starter Pack","priceAed":4.99,"gems":300,"items":["frame:shop:starter","tag:shop:starter"],"fromDay":2},"spending":{"monthlyCapAed":1000,"warnPct":[50,80]},"rarities":{"common":{"label":"Common","color":"#64748b"},"rare":{"label":"Rare","color":"#2563eb"},"epic":{"label":"Epic","color":"#9333ea"},"legendary":{"label":"Legendary","color":"#d97706"}},"dailyShop":{"slots":{"rare":3,"epic":2,"legendary":1}},"items":{"tag:shop:sand":{"name":"Desert Sand tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#f5e6c8","fg":"#78350f"}},"tag:shop:marina":{"name":"Marina Blue tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#0ea5e9","fg":"#ffffff"}},"tag:shop:mint":{"name":"Palm Mint tag","rarity":"common","gems":80,"aed":40000,"availability":"always","look":{"bg":"#10b981","fg":"#ffffff"}},"tag:shop:sunset":{"name":"JBR Sunset tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f97316,#db2777)","fg":"#ffffff"}},"tag:shop:night":{"name":"Desert Night tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"#1e1b4b","fg":"#c7d2fe"}},"tag:shop:rose":{"name":"Rose Garden tag","rarity":"rare","gems":220,"aed":250000,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fda4af,#f472b6)","fg":"#4c0519"}},"tag:shop:pearl":{"name":"Pearl Diver tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#f8fafc,#e2e8f0)","fg":"#334155","border":"#94a3b8"}},"tag:shop:neon":{"name":"Neon Nights tag","rarity":"epic","gems":480,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#22d3ee,#a855f7)","fg":"#ffffff"}},"tag:shop:gold":{"name":"24K Gold tag","rarity":"legendary","gems":1200,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#fde68a,#f59e0b,#b45309)","fg":"#451a03","shine":true}},"tag:shop:diamond":{"name":"Diamond tag","rarity":"legendary","gems":1500,"availability":"rotation","look":{"bg":"linear-gradient(90deg,#e0f2fe,#a5f3fc,#f0abfc)","fg":"#0f172a","shine":true}},"tag:shop:starter":{"name":"New in Dubai tag","rarity":"rare","gems":0,"availability":"pack","look":{"bg":"linear-gradient(90deg,#14b8a6,#f59e0b)","fg":"#ffffff"}},"tag:shop:streak-30":{"name":"30-day streak tag","rarity":"epic","gems":0,"availability":"reward","look":{"bg":"linear-gradient(90deg,#fb923c,#ef4444)","fg":"#ffffff"}},"title:shop:karak":{"name":"Karak Lover","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:mall":{"name":"Mall Explorer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:desert":{"name":"Desert Wanderer","rarity":"common","gems":60,"aed":30000,"availability":"always"},"title:shop:brunch":{"name":"Brunch Royalty","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:skyline":{"name":"Skyline Regular","rarity":"rare","gems":200,"aed":200000,"availability":"rotation"},"title:shop:yacht":{"name":"Yacht Week Captain","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:supercar":{"name":"Supercar Collector","rarity":"epic","gems":450,"availability":"rotation"},"title:shop:burj":{"name":"Burj Royalty","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:goldcard":{"name":"Gold Card Holder","rarity":"legendary","gems":1000,"availability":"rotation"},"title:shop:devoted":{"name":"Devoted Dubaian","rarity":"epic","gems":0,"availability":"reward"},"frame:shop:sand":{"name":"Sandstone frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#e7c98f"}},"frame:shop:teal":{"name":"Creek Teal frame","rarity":"common","gems":90,"aed":45000,"availability":"always","look":{"color":"#14b8a6"}},"frame:shop:coral":{"name":"Coral Reef frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#fb7185"}},"frame:shop:royal":{"name":"Royal Indigo frame","rarity":"rare","gems":240,"aed":280000,"availability":"rotation","look":{"color":"#6366f1"}},"frame:shop:emerald":{"name":"Emerald frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#059669"}},"frame:shop:rosegold":{"name":"Rose Gold frame","rarity":"epic","gems":520,"availability":"rotation","look":{"color":"#e8a598"}},"frame:shop:gold":{"name":"Solid Gold frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#f59e0b","shine":true}},"frame:shop:platinum":{"name":"Platinum frame","rarity":"legendary","gems":1300,"availability":"rotation","look":{"color":"#e5e7eb","shine":true}},"frame:shop:starter":{"name":"Welcome to Dubai frame","rarity":"rare","gems":0,"availability":"pack","look":{"color":"#14b8a6"}},"frame:shop:weekly-star":{"name":"Week Star frame","rarity":"rare","gems":0,"availability":"reward","look":{"color":"#facc15"}},"frame:shop:century":{"name":"Century frame","rarity":"legendary","gems":0,"availability":"reward","look":{"color":"#f43f5e","shine":true}},"paint:shop:sand":{"name":"Desert Sand paint","rarity":"common","gems":100,"aed":50000,"availability":"always","look":{"color":"#c2a878"}},"paint:shop:pearl":{"name":"Pearl White paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#f5f5f0"}},"paint:shop:matte":{"name":"Matte Black paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#111111"}},"paint:shop:lime":{"name":"Electric Lime paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#a3e635"}},"paint:shop:candy":{"name":"Candy Red paint","rarity":"rare","gems":260,"aed":300000,"availability":"rotation","look":{"color":"#c1121f"}},"paint:shop:chrome":{"name":"Chrome Silver paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#c0c7cf"}},"paint:shop:rosegold":{"name":"Rose Gold paint","rarity":"epic","gems":560,"availability":"rotation","look":{"color":"#b76e79"}},"paint:shop:gold":{"name":"Liquid Gold paint","rarity":"legendary","gems":1400,"availability":"rotation","look":{"color":"#d4af37"}},"emote:shop:applause":{"name":"Applause","rarity":"common","gems":80,"availability":"always","look":{"clip":"clap","fx":"👏"},"aed":30000},"emote:shop:salute":{"name":"Salute","rarity":"common","gems":80,"availability":"always","look":{"clip":"wave","fx":"🫡"},"aed":30000},"emote:shop:hearts":{"name":"Hearts","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"💖"}},"emote:shop:dabke":{"name":"Dabke","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"dance","fx":"🪘"}},"emote:shop:toast":{"name":"Mocktail toast","rarity":"rare","gems":250,"availability":"rotation","look":{"clip":"wave","fx":"🥤"}},"emote:shop:khaleeji":{"name":"Khaleeji hair dance","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"dance","fx":"💃"}},"emote:shop:fireworks":{"name":"Fireworks","rarity":"epic","gems":500,"availability":"rotation","look":{"clip":"clap","fx":"🎆"}},"emote:shop:moneyrain":{"name":"Make it rain","rarity":"legendary","gems":1200,"availability":"rotation","look":{"clip":"clap","fx":"💸"}},"title:s2:bargain":{"name":"Bargain Hunter","rarity":"common","gems":0,"availability":"season","season":"s2"},"title:s2:shopper":{"name":"Festival Shopper","rarity":"rare","gems":0,"availability":"season","season":"s2"},"title:s2:royalty":{"name":"Mall Royalty","rarity":"epic","gems":0,"availability":"season","season":"s2"},"title:s2:legend":{"name":"Festival Legend","rarity":"legendary","gems":0,"availability":"season","season":"s2"},"tag:s2:lights":{"name":"Festival Lights tag","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#f472b6,#facc15)","fg":"#3b0764"}},"tag:s2:shopper":{"name":"Big Shopper tag","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#7c3aed,#db2777)","fg":"#ffffff"}},"tag:s2:gold":{"name":"Festival Gold tag","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"bg":"linear-gradient(90deg,#fef08a,#f59e0b,#be185d)","fg":"#3b0764","shine":true}},"frame:s2:confetti":{"name":"Confetti frame","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"color":"#ec4899"}},"frame:s2:lantern":{"name":"Lantern frame","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#f59e0b"}},"frame:s2:fireworks":{"name":"Festival Fireworks frame","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"color":"#a855f7","shine":true}},"emote:s2:bags":{"name":"Shopping spree","rarity":"rare","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🛍️"}},"emote:s2:confetti":{"name":"Confetti pop","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"clip":"clap","fx":"🎊"}},"emote:s2:spin":{"name":"Fireworks spin","rarity":"legendary","gems":0,"availability":"season","season":"s2","look":{"clip":"dance","fx":"🎇"}},"paint:s2:magenta":{"name":"Festival Magenta paint","rarity":"epic","gems":0,"availability":"season","season":"s2","look":{"color":"#c026d3"}}},"dailyLogin":{"cycle":[{"gems":5,"xp":15},{"aed":5000,"xp":15},{"gems":10,"xp":15},{"aed":10000,"xp":15},{"gems":15,"xp":15},{"aed":20000,"xp":15},{"gems":40,"xp":40,"item":"frame:shop:weekly-star"}],"milestones":{"30":{"gems":100,"item":"tag:shop:streak-30"},"60":{"gems":200,"item":"title:shop:devoted"},"100":{"gems":500,"item":"frame:shop:century"}},"saversPerMonth":1},"weeklyQuests":{"perWeek":7,"pool":[{"id":"games","label":"Play 10 arcade games","icon":"🎮","target":10,"gems":15,"xp":60},{"id":"host","label":"Throw a party","icon":"🎉","target":1,"gems":20,"xp":60},{"id":"attend","label":"Go to 2 parties","icon":"🪩","target":2,"gems":15,"xp":60},{"id":"flight","label":"Take a flight","icon":"✈️","target":1,"gems":20,"xp":60},{"id":"messages","label":"Send 20 messages","icon":"💬","target":20,"gems":10,"xp":60},{"id":"friends","label":"Add 2 friends","icon":"🤝","target":2,"gems":15,"xp":60},{"id":"follow","label":"Follow 3 players","icon":"➕","target":3,"gems":10,"xp":60},{"id":"gift","label":"Send money to 3 friends","icon":"🎁","target":3,"gems":15,"xp":60},{"id":"drive","label":"Park your car 3 times","icon":"🚗","target":3,"gems":10,"xp":60},{"id":"lesson","label":"Finish 3 lessons","icon":"📚","target":3,"gems":15,"xp":60},{"id":"login","label":"Log in on 5 days","icon":"🔥","target":5,"gems":20,"xp":60},{"id":"post","label":"Post a photo","icon":"📸","target":1,"gems":10,"xp":60},{"id":"box","label":"Open the daily mystery box on 4 days","icon":"🎁","target":4,"gems":20,"xp":60}]},"seasonPass":{"s2":{"tiers":100,"xpPerTier":60,"passGems":950,"skipGems":150,"maxSkips":25,"free":[{"tier":3,"gems":5},{"tier":6,"aed":20000},{"tier":9,"gems":5},{"tier":12,"aed":20000},{"tier":15,"item":"title:s2:bargain"},{"tier":18,"gems":5},{"tier":21,"aed":20000},{"tier":24,"gems":5},{"tier":27,"aed":20000},{"tier":30,"item":"tag:s2:lights"},{"tier":33,"gems":5},{"tier":36,"aed":20000},{"tier":39,"gems":5},{"tier":42,"aed":20000},{"tier":45,"item":"frame:s2:confetti"},{"tier":48,"gems":5},{"tier":51,"aed":20000},{"tier":54,"gems":5},{"tier":57,"aed":20000},{"tier":60,"item":"emote:s2:bags"},{"tier":63,"gems":5},{"tier":66,"aed":20000},{"tier":69,"gems":5},{"tier":72,"aed":20000},{"tier":75,"item":"title:s2:shopper"},{"tier":78,"gems":5},{"tier":81,"aed":20000},{"tier":84,"gems":5},{"tier":87,"aed":20000},{"tier":90,"item":"emote:shop:applause"},{"tier":93,"gems":5},{"tier":96,"aed":20000},{"tier":99,"gems":5}],"premium":[{"tier":1,"aed":25000},{"tier":2,"aed":25000},{"tier":3,"gems":20},{"tier":4,"aed":25000},{"tier":5,"gems":50},{"tier":6,"gems":20},{"tier":7,"aed":25000},{"tier":8,"aed":25000},{"tier":9,"gems":20},{"tier":10,"item":"frame:s2:lantern"},{"tier":11,"aed":25000},{"tier":12,"gems":20},{"tier":13,"aed":25000},{"tier":14,"aed":25000},{"tier":15,"gems":50},{"tier":16,"aed":25000},{"tier":17,"aed":25000},{"tier":18,"gems":20},{"tier":19,"aed":25000},{"tier":20,"item":"title:s2:royalty"},{"tier":21,"gems":20},{"tier":22,"aed":25000},{"tier":23,"aed":25000},{"tier":24,"gems":20},{"tier":25,"gems":50},{"tier":26,"aed":25000},{"tier":27,"gems":20},{"tier":28,"aed":25000},{"tier":29,"aed":25000},{"tier":30,"item":"emote:s2:confetti"},{"tier":31,"aed":25000},{"tier":32,"aed":25000},{"tier":33,"gems":20},{"tier":34,"aed":25000},{"tier":35,"gems":50},{"tier":36,"gems":20},{"tier":37,"aed":25000},{"tier":38,"aed":25000},{"tier":39,"gems":20},{"tier":40,"item":"tag:s2:shopper"},{"tier":41,"aed":25000},{"tier":42,"gems":20},{"tier":43,"aed":25000},{"tier":44,"aed":25000},{"tier":45,"gems":50},{"tier":46,"aed":25000},{"tier":47,"aed":25000},{"tier":48,"gems":20},{"tier":49,"aed":25000},{"tier":50,"item":"paint:s2:magenta"},{"tier":51,"gems":20},{"tier":52,"aed":25000},{"tier":53,"aed":25000},{"tier":54,"gems":20},{"tier":55,"gems":50},{"tier":56,"aed":25000},{"tier":57,"gems":20},{"tier":58,"aed":25000},{"tier":59,"aed":25000},{"tier":60,"item":"emote:s2:spin"},{"tier":61,"aed":25000},{"tier":62,"aed":25000},{"tier":63,"gems":20},{"tier":64,"aed":25000},{"tier":65,"gems":50},{"tier":66,"gems":20},{"tier":67,"aed":25000},{"tier":68,"aed":25000},{"tier":69,"gems":20},{"tier":70,"item":"title:s2:legend"},{"tier":71,"aed":25000},{"tier":72,"gems":20},{"tier":73,"aed":25000},{"tier":74,"aed":25000},{"tier":75,"gems":50},{"tier":76,"aed":25000},{"tier":77,"aed":25000},{"tier":78,"gems":20},{"tier":79,"aed":25000},{"tier":80,"item":"tag:s2:gold"},{"tier":81,"gems":20},{"tier":82,"aed":25000},{"tier":83,"aed":25000},{"tier":84,"gems":20},{"tier":85,"gems":50},{"tier":86,"aed":25000},{"tier":87,"gems":20},{"tier":88,"aed":25000},{"tier":89,"aed":25000},{"tier":90,"item":"emote:shop:khaleeji"},{"tier":91,"aed":25000},{"tier":92,"aed":25000},{"tier":93,"gems":20},{"tier":94,"aed":25000},{"tier":95,"gems":50},{"tier":96,"gems":20},{"tier":97,"aed":25000},{"tier":98,"aed":25000},{"tier":99,"gems":20},{"tier":100,"item":"frame:s2:fireworks"}]}},"gifting":{"friendsOnly":true,"noteMax":80}}$eng$::jsonb)
on conflict (key) do update set value = excluded.value;
