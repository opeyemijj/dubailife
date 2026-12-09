"use client";

// A new player's first session (the retention review, 2026-12-08): about 2 minutes from sign-up to fun. Their first
// action is a shift at one of the food jobs (Karak House, KFC or McDonald's), which is also their first job and
// first pay; nothing else opens by itself before it (lib/popups). After it, Day 1 is about their home (the daily
// reward, the home tour, decorating); goals, Top users, the map tour and the rest come on Day 2 (lib/popups DAY_TWO).
// Nothing is removed, only spread out.

import { useSyncExternalStore } from "react";
import type { Citizen } from "@/lib/citizenStore";
import { supabase } from "@/lib/supabase/client";

/** The first jobs: each is a food game where a shift is a day's work, paid by how well you do. */
/** `place` is the building on the map you travel to (components/firstjob/FirstJobTrip); `boss` greets you at the door. */
export const FIRST_JOBS = [
  { id: "karak", name: "Karak House", icon: "☕", blurb: "Brew karak and serve luqaimat at Karak House", href: "/cafe?play=1", place: "yalla-karak-cafeteria",
    boss: { name: "Uncle Omar", role: "the manager", line: "You made it! Wash your hands, apron on. The karak won't brew itself." } },
  { id: "kfc", name: "KFC", icon: "🍗", blurb: "Fry chicken and serve buckets on Sheikh Zayed Road", href: "/kitchen/kfc", place: "kfc-szr",
    boss: { name: "Priya", role: "the shift manager", line: "Welcome to the team! Cap on, the lunch rush starts now." } },
  { id: "mcd", name: "McDonald's", icon: "🍔", blurb: "Grill burgers and serve meals", href: "/kitchen/mcd", place: "mcdonalds-szr",
    boss: { name: "Hassan", role: "the crew trainer", line: "Good timing! Grab a cap, I'll put you on the grill." } },
] as const;
export type FirstJob = (typeof FIRST_JOBS)[number]["id"];

const DAY = 86_400_000;
/** Whole days since the account was made (0 on the first day). */
export function accountDay(c: Pick<Citizen, "createdAt"> | null | undefined): number {
  const t = c?.createdAt ? Date.parse(c.createdAt) : NaN;
  return Number.isFinite(t) ? Math.max(0, Math.floor((Date.now() - t) / DAY)) : 99;
}
/** Their first day: the quiet, guided session. */
export const isFirstDay = (c: Pick<Citizen, "createdAt"> | null | undefined) => accountDay(c) < 1;

// ---------------------------------------------------------------- the first shift

const SHIFT = "dl_first_shift";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

/** A food-job shift has ended on this device (a guest's too). */
export const FIRST_SHIFT_EVENT = "dl:shift-done";
export function noteShiftDone() {
  write(SHIFT, String(Date.now()));
  emit();
  try { window.dispatchEvent(new Event(FIRST_SHIFT_EVENT)); } catch { /* not in a browser */ }
}
/** Worked a shift on this device (not a hook: lib/popups). */
export const firstShiftWorked = () => !!read(SHIFT);

/** Worked a shift yet (on this device, or the account is past its first day). */
export function useFirstShiftDone(c: Pick<Citizen, "createdAt"> | null | undefined): boolean {
  const done = useSyncExternalStore(subscribe, firstShiftWorked, () => false);
  return done || !isFirstDay(c);
}

// ---------------------------------------------------------------- a guest's shift, kept until they sign up

const GUEST = "dl_guest_shift";
export interface GuestShift { job: FirstJob; stars: number; aed: number; at: number }
export function saveGuestShift(s: GuestShift) { write(GUEST, JSON.stringify(s)); noteShiftDone(); }
export function guestShift(): GuestShift | null {
  try { const s = JSON.parse(read(GUEST) ?? "null") as GuestShift | null; return s && Date.now() - s.at < 7 * DAY ? s : null; } catch { return null; }
}
/** What the account is paid for it (claim_first_shift): what the game showed, up to AED 600, or the stars' amount. */
export const guestPay = (s: Pick<GuestShift, "stars" | "aed">) => Math.max([0, 200, 400, 600][Math.min(3, Math.max(0, s.stars))] ?? 0, Math.min(600, Math.max(0, Math.round(s.aed || 0))));
export function clearGuestShift() { try { localStorage.removeItem(GUEST); } catch { /* storage blocked */ } }

/** The guest funnel for the back office (track_guest_step, anonymous daily counts): a guest started their free
 *  shift, or finished it. Each device sends each step once. */
export function trackGuestStep(step: "started" | "finished") {
  const key = `dl_gf_${step}`;
  if (read(key)) return;
  write(key, String(Date.now()));
  void supabase().rpc("track_guest_step", { p_step: step }).then(({ error }) => { if (error) { try { localStorage.removeItem(key); } catch { /* storage blocked */ } } });
}
