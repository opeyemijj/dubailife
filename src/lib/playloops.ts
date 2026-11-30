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
  not_enough_gems: "Not enough Gems.",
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
