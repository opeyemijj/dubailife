"use client";

// Gems, the store, the login calendar and weekly quests (engagement Phase 1). Config: src/data/engagement/engagement.json;
// the server (supabase/migrations/*_gems_store.sql) owns balances, prices, the daily shop, rewards and what's owned.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { refreshCitizen } from "@/lib/citizenStore";
import ENG from "@/data/engagement/engagement.json";

export { ENG };
export type Rarity = "common" | "rare" | "epic" | "legendary";
export interface ItemLook { bg?: string; fg?: string; border?: string; color?: string; shine?: boolean; clip?: "dance" | "clap" | "wave"; fx?: string }
export interface StoreItem { id: string; name: string; kind: string; rarity: Rarity; gems: number; aed?: number; availability: string; look?: ItemLook }

const RAW = ENG.items as Record<string, Omit<StoreItem, "id" | "kind">>;
export const ITEMS: StoreItem[] = Object.entries(RAW).map(([id, v]) => ({ id, kind: id.split(":")[0], ...v }) as StoreItem);
/** Player-designed tags (approved in the admin console), learned at runtime from the server. */
const EXTRA = new Map<string, StoreItem>();
export function registerItems(list: Array<{ id: string; name: string; look: ItemLook; gems?: number }>) {
  for (const d of list) EXTRA.set(d.id, { id: d.id, name: d.name, kind: d.id.split(":")[0], rarity: "epic", gems: d.gems ?? 0, availability: "ugc", look: d.look });
}
export const itemById = (id: string | null | undefined): StoreItem | null => (id ? ITEMS.find((i) => i.id === id) ?? EXTRA.get(id) ?? null : null);
export const RARITY = ENG.rarities as Record<Rarity, { label: string; color: string }>;
export const KIND_LABEL: Record<string, string> = { tag: "Name tags", title: "Titles", frame: "Frames", emote: "Emotes", paint: "Car paints" };
export const KIND_ICON: Record<string, string> = { tag: "🏷️", title: "🎖️", frame: "🖼️", emote: "💃", paint: "🎨" };

export interface Spending { spent: number; pending: number; cap: number; warnPct: number[] }
export interface StoreState {
  gems: number; earned: number; bought: number; today: string[]; nextAt: string;
  owned: string[]; equipped: string[]; wishlist: string[]; discountPct: number;
  firstDouble: boolean; starter: boolean;
  pending: Array<{ id: string; purpose: string; ref: string; amount: number; at: string }>;
  spending: Spending;
}

export async function loadStore(): Promise<StoreState | null> {
  const { data } = await supabase().rpc("store_state");
  return (data as StoreState) ?? null;
}

const STORE_ERRORS: Record<string, string> = {
  not_enough_gems: "Not enough Gems.",
  profiles_balance_check: "Not enough AED in your wallet.",
  insufficient_funds: "Not enough AED in your wallet.",
  not_in_shop: "That's not in today's shop any more.",
  already_owned: "You already own it.",
  gems_only: "That one is Gems only.",
  not_for_sale: "That isn't for sale.",
  spend_limit: "That would go over your monthly spending limit.",
  starter_unavailable: "The starter pack isn't available on your account.",
  already_claimed: "Already collected.",
  not_done: "Not finished yet.",
  friends_only: "You can only send gifts to friends.",
  they_own_it: "They already have that one.",
  invalid_recipient: "You can't send a gift to them.",
};
export const storeError = (m: string) => STORE_ERRORS[Object.keys(STORE_ERRORS).find((k) => m.includes(k)) ?? ""] ?? "Something went wrong. Try again.";

/** Buy an item; returns an error message or null. */
export async function buyItem(id: string, currency: "gems" | "aed"): Promise<string | null> {
  const { error } = await supabase().rpc("buy_store_item", { p_item: id, p_currency: currency });
  if (error) return storeError(error.message);
  refreshCitizen();
  emitGems();
  return null;
}
export async function toggleWish(id: string): Promise<boolean | null> {
  const { data, error } = await supabase().rpc("toggle_wish", { p_item: id });
  return error ? null : !!data;
}
export async function wear(kind: string, id: string | null): Promise<string | null> {
  const { error } = await supabase().rpc("equip_cosmetic", { p_kind: kind, p_item: id });
  if (!error) styleCache.clear();
  return error ? "Couldn't change it." : null;
}

// ---------------------------------------------------------------- gifts (F-10)

export interface Friend { id: string; username: string; look?: Parameters<typeof import("@/components/avatar/roster").presetFor>[0] | null }
export async function loadFriends(): Promise<Friend[]> {
  const { data } = await supabase().rpc("my_friends_list");
  return (data as Friend[]) ?? [];
}
export async function giftItem(id: string, to: string, note: string): Promise<string | null> {
  const { error } = await supabase().rpc("gift_store_item", { p_item: id, p_to: to, p_note: note || null });
  if (error) return storeError(error.message);
  emitGems();
  return null;
}
export interface NewGift { id: number; item: string; note: string | null; from: string; at: string }
export async function loadNewGifts(): Promise<NewGift[]> {
  const { data } = await supabase().rpc("my_new_gifts");
  return (data as NewGift[]) ?? [];
}
export const openGifts = () => supabase().rpc("open_gifts");

// ---------------------------------------------------------------- emotes (F-6)

/** Every emote a player can use: two everyone has, plus the ones they own. */
export const FREE_EMOTES = [
  { id: "free:wave", name: "Wave", look: { clip: "wave" as const, fx: "👋" } },
  { id: "free:clap", name: "Clap", look: { clip: "clap" as const, fx: "👏" } },
];
export function useMyEmotes(userId: string | null | undefined) {
  const [owned, setOwned] = useState<StoreItem[]>([]);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    void supabase().from("player_cosmetics").select("item_id").eq("user_id", userId).like("item_id", "emote:%")
      .then(({ data }) => { if (live) setOwned((data ?? []).map((r) => itemById(r.item_id)).filter((i): i is StoreItem => !!i)); });
    return () => { live = false; };
  }, [userId]);
  return [...FREE_EMOTES, ...owned.map((i) => ({ id: i.id, name: i.name, look: { clip: i.look?.clip ?? "dance", fx: i.look?.fx ?? "✨" } }))];
}

// ---------------------------------------------------------------- the Gem count in the top bar

const GEMS_EVENT = "dubai:gems-changed";
export const emitGems = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(GEMS_EVENT)); };

/** The signed-in player's Gems (null while loading or signed out). Refreshes after purchases and rewards. */
export function useGems(signedIn: boolean): number | null {
  const [n, setN] = useState<number | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const load = () => void supabase().from("gem_wallets").select("earned, bought").maybeSingle()
      .then(({ data }) => { if (live) setN(data ? Number(data.earned) + Number(data.bought) : 0); });
    load();
    window.addEventListener(GEMS_EVENT, load);
    return () => { live = false; window.removeEventListener(GEMS_EVENT, load); };
  }, [signedIn]);
  return signedIn ? n : null;
}

// ---------------------------------------------------------------- what other players wear (G: seen by others)

export interface PlayerStyle { title?: string; frame?: string; tag?: string; badge?: string }
const styleCache = new Map<string, PlayerStyle>();

/** Equipped titles, frames, badges and name tags for these players (cosmetics are public). */
export function usePlayerStyles(ids: string[]): Record<string, PlayerStyle> {
  const key = [...new Set(ids)].sort().join(",");
  const [out, setOut] = useState<Record<string, PlayerStyle>>({});
  useEffect(() => {
    const want = key ? key.split(",") : [];
    const missing = want.filter((id) => !styleCache.has(id));
    const fill = () => setOut(Object.fromEntries(want.map((id) => [id, styleCache.get(id) ?? {}])));
    if (!missing.length) { fill(); return; }
    let live = true;
    void supabase().from("player_cosmetics").select("user_id, item_id").eq("equipped", true).in("user_id", missing)
      .then(({ data }) => {
        for (const id of missing) styleCache.set(id, {});
        // Player-designed tags aren't in the config: look them up once.
        const unknown = [...new Set((data ?? []).map((r) => String(r.item_id)).filter((i) => i.startsWith("tag:ugc:") && !itemById(i)))];
        if (unknown.length) void supabase().from("ugc_items").select("id, name, look").in("id", unknown).then(({ data: d }) => { registerItems((d ?? []) as Array<{ id: string; name: string; look: ItemLook }>); if (live) fill(); });
        for (const r of data ?? []) {
          const kind = String(r.item_id).split(":")[0] as keyof PlayerStyle;
          styleCache.set(r.user_id, { ...styleCache.get(r.user_id), [kind]: r.item_id });
        }
        if (live) fill();
      });
    return () => { live = false; };
  }, [key]);
  return out;
}

/** CSS for a name tag item. */
export function tagStyle(id?: string | null): React.CSSProperties | null {
  const look = itemById(id)?.look;
  if (!look?.bg) return null;
  return { background: look.bg, color: look.fg, border: look.border ? `1px solid ${look.border}` : undefined };
}

// ---------------------------------------------------------------- Gem packs and the starter pack

export const GEM_PACKS = ENG.gemPacks;
export const STARTER = ENG.starter;
export async function orderGems(pack: string): Promise<string | null> {
  const { error } = await supabase().rpc("create_gem_payment", { p_pack: pack });
  return error ? storeError(error.message) : null;
}
export async function orderStarter(): Promise<string | null> {
  const { error } = await supabase().rpc("create_starter_payment");
  return error ? storeError(error.message) : null;
}

// ---------------------------------------------------------------- login calendar

export interface LoginReward { gems?: number; aed?: number; xp?: number; item?: string }
export interface DailyLogin {
  streak: number; claimedToday: boolean; day: number; cyclePos: number; cycle: LoginReward[]; saversLeft: number;
  nextMilestone: number | null; milestones: Record<string, LoginReward>; nextAt: string;
}
export async function loadDailyLogin(): Promise<DailyLogin | null> {
  const { data } = await supabase().rpc("my_daily_login");
  return (data as DailyLogin) ?? null;
}
export async function claimDailyLogin(): Promise<{ day: number; gems: number; aed: number; items: string[]; xp: number; milestone: boolean } | { error: string }> {
  const { data, error } = await supabase().rpc("claim_daily_login");
  if (error) return { error: storeError(error.message) };
  refreshCitizen();
  emitGems();
  return data as { day: number; gems: number; aed: number; items: string[]; xp: number; milestone: boolean };
}

// ---------------------------------------------------------------- weekly quests

export interface WeeklyQuest { id: string; count: number; target: number; done: boolean; claimed: boolean; gems: number; xp: number }
export const QUEST_INFO = Object.fromEntries(ENG.weeklyQuests.pool.map((q) => [q.id, q]));
export async function loadWeeklyQuests(): Promise<{ week: number; endsAt: string; quests: WeeklyQuest[] } | null> {
  const { data } = await supabase().rpc("my_weekly_quests");
  return (data as { week: number; endsAt: string; quests: WeeklyQuest[] }) ?? null;
}
export async function claimWeeklyQuest(id: string): Promise<string | null> {
  const { error } = await supabase().rpc("claim_weekly_quest", { p_quest: id });
  if (error) return storeError(error.message);
  emitGems();
  return null;
}

/** "3h 20m" until a time. */
export function timeLeft(iso: string, now = Date.now()) {
  const ms = Math.max(0, Date.parse(iso) - now);
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000);
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h ? `${h}h ${m}m` : `${m}m`;
}
