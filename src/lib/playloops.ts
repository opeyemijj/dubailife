"use client";

// Engagement Phase 3: the sticker album, help requests, party crashes and the karak café (merge-2). The server
// (supabase/migrations/*_album_cafe_crash.sql) owns energy, packs, stickers, orders, stars, rewards and crashes; the café
// board itself (which items sit where) is the player's own and is saved as-is.

import { supabase } from "@/lib/supabase/client";
import { refreshCitizen } from "@/lib/citizenStore";
import { emitGems } from "@/lib/gems";
import ENG from "@/data/engagement/engagement.json";
import STORY from "@/data/engagement/cafe-story.json";

export { STORY };
export const ALBUM = ENG.album;
export const CAFE = ENG.cafe;
export const HELP = ENG.help;
export const CRASH = ENG.crash;
export const ENERGY = ENG.energy;

const ERRORS: Record<string, string> = {
  not_enough_energy: "Out of energy. It refills over time, or ask friends for some.",
  not_enough_gems: "Not enough money.",
  not_enough_aed: "Not enough money in your wallet.",
  not_enough_stars: "Not enough stars yet. Serve more orders.",
  not_made: "Make the items on the board first.",
  not_open: "That order is gone.",
  no_packs: "No packs to open. Log in, finish quests and serve café orders to earn them.",
  album_closed: "The album is closed right now.",
  friends_only: "That only works with friends.",
  no_spare: "You need a spare (2 or more) to send one.",
  gold_locked: "Gold stickers can only be sent on gold trade weekends.",
  send_limit: "That's all the stickers you can send today.",
  crashed_today: "You already crashed their party today.",
  target_tired: "They've been crashed enough today. Try tomorrow.",
  own_request: "That's your own request.",
  already_helped: "You already helped with this one.",
  request_full: "They already got all the help they need.",
  already_done: "Already done.",
  piggy_not_ready: "The piggy bank isn't full enough yet.",
  max_slots: "You have all the storage slots.",
  story_done: "You've read every scene so far. More soon!",
  spend_limit: "That would go over your monthly spending limit.",
};
export const loopError = (m: string) => ERRORS[Object.keys(ERRORS).find((k) => m.includes(k)) ?? ""] ?? "Something went wrong. Try again.";

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const { data, error } = await supabase().rpc(fn, args);
  return { data: (data as T) ?? null, error: error ? loopError(error.message) : null };
}

// ---------------------------------------------------------------- album

export type Sticker = (typeof ALBUM.sets)[number]["stickers"][number];
export const STICKERS: Record<string, Sticker & { set: string }> = Object.fromEntries(ALBUM.sets.flatMap((s) => s.stickers.map((k) => [k.id, { ...k, set: s.id }])));
export interface MyAlbum { album: string; active: boolean; goldOpen: boolean; owned: Record<string, number>; packs: number; sets: string[]; sentToday: number; received: Array<{ sticker: string; from: string }> }
export const loadAlbum = () => call<MyAlbum>("my_album");
export const openPack = async () => { const r = await call<{ stickers: Array<{ id: string; stars: number; new: boolean }>; sets: string[] }>("open_sticker_pack"); if (!r.error) { emitGems(); refreshCitizen(); } return r; };
export const sendSticker = (to: string, sticker: string) => call<{ ok: boolean }>("send_sticker", { p_to: to, p_sticker: sticker });
export const friendsWithSpare = (sticker: string) => call<Array<{ id: string; username: string }>>("friends_with_spare", { p_sticker: sticker });
export const seenStickers = () => supabase().rpc("seen_stickers");

// ---------------------------------------------------------------- help

export const askForEnergy = () => call<number>("ask_for_energy");
export const helpInfo = (id: number) => call<{ id: number; username: string; mine: boolean; helped: boolean; full: boolean; energy: number }>("help_request_info", { p_id: id });
export const giveHelp = async (id: number) => { const r = await call<{ gems: number; energy: number }>("give_help", { p_id: id }); if (!r.error) emitGems(); return r; };

// ---------------------------------------------------------------- crashes

export interface MyCrashes { shields: number; shieldCap: number; new: Array<{ id: number; from: string; fromId: string; amount: number; shielded: boolean; at: string }>; crashedToday: string[] }
export const loadCrashes = () => call<MyCrashes>("my_crashes");
export const seenCrashes = () => supabase().rpc("seen_crashes");
export const crashPlayer = async (id: string) => { const r = await call<{ shielded: boolean; amount: number; target: string }>("crash_player", { p_target: id }); if (!r.error) refreshCitizen(); return r; };

// ---------------------------------------------------------------- café

export type Chain = keyof typeof CAFE.chains;
export const CHAINS = Object.keys(CAFE.chains) as Chain[];
export interface Order { n: number; items: Array<{ chain: Chain; level: number }>; cost: number; stars: number; aed: number; customer: string }
export interface MyCafe { board: Board | null; stars: number; scene: number; reno: Record<string, number>; piggy: number; slots: number; ordersDone: number; energy: number; gems: number; energyAt: string | null; orders: Order[]; piggyPending: boolean }
export type Cell = null | { k: "gen"; chain: Chain; charges: number; readyAt: number } | { k: "item"; chain: Chain; level: number } | { k: "bubble"; chain: Chain; level: number; until: number };
export interface Board { cells: Cell[]; store: Array<{ chain: Chain; level: number }>; seen: Record<string, number> }

export const loadCafe = () => call<MyCafe>("my_cafe");
export const cafeTap = (n: number) => call<number>("cafe_tap", { p_taps: n });
export const cafeSave = (b: Board) => supabase().rpc("cafe_save", { p_board: b });
export const cafeServe = async (n: number) => { const r = await call<{ stars: number; aed: number; pack: boolean; piggy: number; orders: Order[] }>("cafe_serve", { p_order: n }); if (!r.error) refreshCitizen(); return r; };
export const cafeScene = () => call<number>("cafe_next_scene");
export const cafeRenovate = (step: string, option: number) => call<Record<string, number>>("cafe_renovate", { p_step: step, p_option: option });
export const cafeBuy = async (what: "bubble" | "skip" | "slot", n: number) => { const r = await call<{ gems: number; price: number }>("cafe_buy", { p_what: what, p_n: n }); if (!r.error) emitGems(); return r; };
export const orderPiggy = async () => { const r = await call<string>("create_piggy_payment"); return r.error; };

export const itemName = (chain: Chain, level: number) => CAFE.chains[chain].items[level - 1];
export const itemIcon = (chain: Chain, level: number) => CAFE.chains[chain].icons[level - 1];
export const MAX_LEVEL = 8;

/** A fresh board: the three generators in the middle row. */
export function newBoard(): Board {
  const { cols, rows } = CAFE.board;
  const cells: Cell[] = Array.from({ length: cols * rows }, () => null);
  const mid = Math.floor(rows / 2) * cols;
  CHAINS.forEach((chain, i) => { cells[mid + 2 + i] = { k: "gen", chain, charges: CAFE.generatorCharges, readyAt: 0 }; });
  return { cells, store: [], seen: {} };
}

// ---------------------------------------------------------------- Phase 4: crews, tournaments, live events, VIP

export const CREWS = ENG.crews;
export const TOURNAMENTS = ENG.tournaments;
export const LIVE_EVENTS = ENG.liveEvents;
export const VIP = ENG.vip;

Object.assign(ERRORS, {
  already_in_crew: "You're already in a crew.",
  invalid_name: "Pick a name of 3 to 24 letters (no links or phone numbers).",
  name_taken: "That crew name is taken.",
  crew_full: "That crew is full.",
  crew_closed: "That crew isn't taking new members.",
  not_in_crew: "Join a crew first.",
  not_owner: "Only the crew's owner can do that.",
  no_links: "No links in crew chat.",
  slow_down: "Slow down a little.",
  no_prize: "No prize this time.",
  not_running: "That isn't on right now.",
  not_over: "It isn't over yet.",
  not_joined: "You didn't join that one.",
  needs_plus: "That's for Dubai Plus members.",
  profiles_balance_check: "Not enough AED in your wallet.",
});

export interface CrewMember { id: string; username: string; look?: Parameters<typeof import("@/components/avatar/roster").presetFor>[0] | null; role: string; points: number }
export interface MyCrew {
  id: number; name: string; badge: string; open: boolean; mine: boolean; week: number; endsAt: string;
  members: CrewMember[]; war: { rank: number; points: number; crews: number } | null;
  lastWar: { week: number; rank: number; claimed: boolean } | null;
  build: { name: string; energy: number; milestones: Array<{ energy: number; gems: number }>; claimed: string[] };
  chat: Array<{ id: number; username: string; body: string; at: string }>;
}
export interface CrewRow { id: number; name: string; badge: string; open: boolean; members: number; points: number; rank: number | null }
export const loadMyCrew = () => call<MyCrew | null>("my_crew");
export const findCrews = (q?: string) => call<CrewRow[]>("find_crews", { p_q: q || null });
export const createCrew = async (name: string, badge: string) => { const r = await call<number>("create_crew", { p_name: name, p_badge: badge }); if (!r.error) refreshCitizen(); return r; };
export const joinCrew = (id: number) => call<null>("join_crew", { p_crew: id });
export const leaveCrew = () => call<null>("leave_crew");
export const kickMember = (id: string) => call<null>("crew_kick", { p_user: id });
export const setCrewOpen = (open: boolean) => call<null>("crew_set_open", { p_open: open });
export const crewSay = (body: string) => call<null>("crew_say", { p_body: body });
export const crewBuildGive = (n: number) => call<number>("crew_build_give", { p_energy: n });
export const crewClaim = async (what: string) => { const r = await call<number>("crew_claim", { p_what: what }); if (!r.error) emitGems(); return r; };

export type Tournament = (typeof TOURNAMENTS)[number];
export interface WhatsOn {
  live: Array<(typeof LIVE_EVENTS)[number] & { claimed: boolean }>;
  tournaments: Array<Tournament & { joined: boolean; claimed: boolean }>;
  boosts: Array<{ id: string; label: string; kind: string; x: number }>;
}
export const loadWhatsOn = () => call<WhatsOn>("whats_on");
export const joinTournament = (id: string) => call<number>("join_tournament", { p_id: id });
export const tournamentView = (id: string) => call<{ joined: boolean; claimed: boolean; standings: Array<{ id: string; username: string; score: number; me: boolean }> }>("tournament_view", { p_id: id });
export const claimTournament = async (id: string) => { const r = await call<number>("claim_tournament", { p_id: id }); if (!r.error) emitGems(); return r; };
export const claimLiveEvent = async (id: string) => { const r = await call<{ gems: number; item?: string }>("claim_live_event", { p_id: id }); if (!r.error) emitGems(); return r; };
export const claimVipGems = async () => { const r = await call<number>("claim_vip_gems"); if (!r.error) emitGems(); return r; };
export const vipGemsClaimed = () => call<boolean>("vip_gems_claimed");

// ---------------------------------------------------------------- Phase 5: the Souk, trades, designs, creators, landmarks

export const MARKET = ENG.market;
export const UGC = ENG.ugc;
export const LANDMARKS = ENG.landmarks;
export const LADDER = ENG.referralLadder;

Object.assign(ERRORS, {
  sold_out: "Sold out: every one of these has an owner.",
  not_tradeable: "That can't change hands yet (items must be yours for 24 hours, and rewards can't be traded).",
  already_listed: "It's already for sale.",
  invalid_price: "Choose a price between AED 100k and AED 1B.",
  own_listing: "That's your own listing.",
  invalid_colour: "Pick the colours again.",
  too_many_pending: "You have 3 designs waiting for review already.",
  unknown_code: "No creator has that code.",
  own_code: "That's your own code.",
  already_set: "You already support a creator.",
  already_liked: "You already liked their home this week.",
  too_many_offers: "You have 10 trade offers open already.",
  not_yours: "That offer isn't for you.",
  unknown_landmark: "Unknown landmark.",
});

export interface Listing { id: number; item: string; serial: number | null; price: number; seller: string; mine: boolean }
export interface Souk {
  open: Listing[]; sales: Array<{ item: string; serial: number | null; price: number; at: string }>;
  mine: Array<{ item: string; serial: number | null; tradeable: boolean; listed: boolean }>;
  trades: Array<{ id: number; from: string; to: string; give: string; want: string; incoming: boolean }>;
  feePct: number;
}
export const loadSouk = () => call<Souk>("souk");
export const listForSale = (item: string, price: number) => call<number>("list_for_sale", { p_item: item, p_price: price });
export const cancelListing = (id: number) => call<null>("cancel_listing", { p_id: id });
export const buyListing = async (id: number) => { const r = await call<{ item: string; serial: number | null }>("buy_listing", { p_id: id }); if (!r.error) emitGems(); return r; };
export const friendTradeables = (id: string) => call<Array<{ item: string; serial: number | null }>>("friend_tradeables", { p_friend: id });
export const offerTrade = (to: string, give: string, want: string) => call<number>("offer_trade", { p_to: to, p_give: give, p_want: want });
export const answerTrade = (id: number, accept: boolean) => call<null>("answer_trade", { p_id: id, p_accept: accept });

export const limitedStats = () => call<Record<string, { supply: number; sold: number }>>("limited_stats");
export const itemOwners = (id: string) => call<Array<{ username: string; serial: number | null }>>("item_owners", { p_item: id });

export interface Design { id: string; name: string; look: { bg: string; fg: string }; gems: number; status: "pending" | "approved" | "rejected"; creator: string; mine: boolean; sold: number }
export const loadDesigns = () => call<Design[]>("store_designs");
export const submitDesign = (name: string, bg1: string, bg2: string, fg: string) => call<string>("submit_tag_design", { p_name: name, p_bg1: bg1, p_bg2: bg2, p_fg: fg });

export interface MyCreator { supporting: { code: string; creator: string } | null; myCodes: string[]; supporters: number; earnedAed: number; paidAed: number; sharePct: number }
export const loadCreator = () => call<MyCreator>("my_creator");
export const setCreatorCode = (code: string) => call<string>("set_creator_code", { p_code: code });

export const loadLandmarks = () => call<Record<string, number>>("my_landmarks");
export const buildLandmark = async (city: string, landmark: string) => { const r = await call<{ stage: number; gems: number; cityDone: boolean }>("build_landmark", { p_city: city, p_landmark: landmark }); if (!r.error) { emitGems(); refreshCitizen(); } return r; };

export const homeLikes = (owner: string) => call<{ hasHome: boolean; week: number; total: number; liked: boolean }>("home_likes_info", { p_owner: owner });
export const likeHome = (owner: string) => call<number>("like_home", { p_owner: owner });
export const homesOfTheWeek = () => call<Array<{ id: string; username: string; likes: number }>>("homes_of_the_week", { p_limit: 5 });

export const loadLadder = () => call<{ joined: number; rungs: typeof LADDER; claimed: number[] }>("my_referral_ladder");
export const claimRung = async (n: number) => { const r = await call<unknown>("claim_referral_rung", { p_n: n }); if (!r.error) emitGems(); return r; };

// ---------------------------------------------------------------- outfits, café races and events, season recap, private parties

Object.assign(ERRORS, {
  no_slot: "Buy another outfit slot first.",
  purchases_locked: "Purchases are paused on your account. Contact support.",
  not_host: "Only the host can do that.",
});

export interface SavedLook { slot: number; name: string; look: import("@/components/avatar/roster").AvatarLookProps; worn: string[] }
export const loadLooks = () => call<{ slots: number; max: number; slotGems: number; looks: SavedLook[] }>("my_looks");
export const saveLook = (slot: number, name: string, look: unknown, worn: string[]) => call<null>("save_look", { p_slot: slot, p_name: name, p_look: look, p_worn: worn });
export const deleteLook = (slot: number) => call<null>("delete_look", { p_slot: slot });
export const buyLookSlot = async () => { const r = await call<number>("buy_look_slot"); if (!r.error) emitGems(); return r; };

export const CAFE_RACE = ENG.cafeRace;
export interface CafeRace { id: number; endsAt: string; target: number; prizes: number[]; racers: Array<{ username: string; me: boolean; place: number | null; orders: number }>; mine: { place: number | null; claimed: boolean } }
export const loadCafeRace = () => call<CafeRace | null>("my_cafe_race");
export const joinCafeRace = () => call<CafeRace>("join_cafe_race");
export const claimCafeRace = async () => { const r = await call<number>("claim_cafe_race"); if (!r.error) emitGems(); return r; };
export type CafeEvent = (typeof ENG.cafeEvents)[number] & { orders: number; claimed: number[] };
export const loadCafeEvent = () => call<CafeEvent | null>("my_cafe_event");
export const claimCafeEvent = async (id: string, k: number) => { const r = await call<unknown>("claim_cafe_event", { p_event: id, p_milestone: k }); if (!r.error) emitGems(); return r; };

export interface Recap { season: string; xp: number; rewards: number; premium: boolean; logins: number; quests: number; cafe: number; parties: number; flights: number; games: number; crashes: number; gifts: number; stickers: number; friends: number }
export const loadRecap = (season: string) => call<Recap>("season_recap", { p_season: season });

export const PRIVATE_PARTY = ENG.privateParty;
export const makePartyPrivate = async (code: string) => { const r = await call<null>("make_party_private", { p_code: code }); if (!r.error) emitGems(); return r; };
