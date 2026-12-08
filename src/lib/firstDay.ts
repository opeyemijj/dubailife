"use client";

// A new player's first session (the retention review, 2026-12-08): about 2 minutes from sign-up to fun. Their first
// action is a shift at one of the food jobs (the Karak café, KFC or McDonald's), which is also their first job and
// first pay; nothing else opens by itself before it. Day-1 extras (ventures, dating, family…) unlock from day 3;
// asks for notifications and the app wait for day 2 and a good moment (a shift with 2+ stars).

import { useSyncExternalStore } from "react";
import type { Citizen } from "@/lib/citizenStore";

/** The first jobs: each is a food game where a shift is a day's work, paid by how well you do. */
export const FIRST_JOBS = [
  { id: "karak", name: "Karak café", icon: "☕", blurb: "Brew karak and serve luqaimat at Uncle Omar's café", href: "/cafe?play=1" },
  { id: "kfc", name: "KFC", icon: "🍗", blurb: "Fry chicken and serve buckets on Sheikh Zayed Road", href: "/kitchen/kfc" },
  { id: "mcd", name: "McDonald's", icon: "🍔", blurb: "Grill burgers and serve meals", href: "/kitchen/mcd" },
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
/** Ventures, dating, family, books, the driving school and the Investors page open from day 3. */
export const EXTRAS_FROM_DAY = 2;
export const extrasOpen = (c: Pick<Citizen, "createdAt"> | null | undefined) => accountDay(c) >= EXTRAS_FROM_DAY;

// ---------------------------------------------------------------- the first shift

const SHIFT = "dl_first_shift";
const GOOD = "dl_good_moment";
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

/** A food-job shift has ended on this device (a guest's too). `stars` 2+ is a good moment to ask for things. */
export function noteShiftDone(stars: number) {
  write(SHIFT, String(Date.now()));
  if (stars >= 2) write(GOOD, String(Date.now()));
  emit();
}

/** Worked a shift yet (on this device, or the account is past its first day). */
export function useFirstShiftDone(c: Pick<Citizen, "createdAt"> | null | undefined): boolean {
  const done = useSyncExternalStore(subscribe, () => !!read(SHIFT), () => false);
  return done || !isFirstDay(c);
}

/** Asking to install the app or turn on notifications: from day 2, within half an hour of a good shift. */
const recentGood = () => Date.now() - Number(read(GOOD) ?? 0) < 30 * 60_000;
export function useGoodMomentToAsk(c: Pick<Citizen, "createdAt"> | null | undefined): boolean {
  const good = useSyncExternalStore(subscribe, recentGood, () => false);
  return good && !isFirstDay(c);
}

// ---------------------------------------------------------------- a guest's shift, kept until they sign up

const GUEST = "dl_guest_shift";
export interface GuestShift { job: FirstJob; stars: number; aed: number; at: number }
export function saveGuestShift(s: GuestShift) { write(GUEST, JSON.stringify(s)); noteShiftDone(s.stars); }
export function guestShift(): GuestShift | null {
  try { const s = JSON.parse(read(GUEST) ?? "null") as GuestShift | null; return s && Date.now() - s.at < 7 * DAY ? s : null; } catch { return null; }
}
export function clearGuestShift() { try { localStorage.removeItem(GUEST); } catch { /* storage blocked */ } }
