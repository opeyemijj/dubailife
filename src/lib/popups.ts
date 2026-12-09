"use client";

// One popup at a time, in order. Every popup that opens by itself (the morning scene, payday, What's new, a knock at
// the door, a game invite…) asks for a turn here instead of checking the screen for itself; the most important one
// waiting goes first (then whoever asked first), and only when the screen is clear: no other popup, nothing the
// player has opened (a menu, a sheet, the wardrobe, the phone, a game, a journey: they say so with useScreenBusy),
// and no dialog on screen. Nothing is dropped: a popup that's waiting just waits its turn. Between one closing and
// the next a short pause, so they don't land on top of each other's closing.

import { useEffect, useId, useSyncExternalStore } from "react";
import { getCitizenState } from "@/lib/citizenStore";
import { FIRST_SHIFT_EVENT, accountDay, firstShiftWorked, isFirstDay } from "@/lib/firstDay";

/** Which goes first (lower first). */
export const POPUP = {
  /** The age check: before anything. */
  system: 0,
  /** Can't wait: labour starting, held in custody. */
  urgent: 1,
  /** Someone's waiting on you: a knock, a game or boxing invite, a proposal, the decorator, a friend request. */
  live: 2,
  /** Today's: the morning, payday, setting goals, app setup, the move-in guide, the scam call, a fine. */
  daily: 3,
  /** News and asks: What's new, Discover, turning on notifications. */
  promo: 4,
  /** Tips: the two-finger slide. */
  hint: 5,
} as const;

interface Ask { id: string; priority: number; at: number }
const queue = new Map<string, Ask>();
const busy = new Set<string>();
let current: string | null = null;
let gapUntil = 0;
let retry: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
const GAP_MS = 600;

/** A dialog on screen that hasn't come through here (marked role="dialog" or aria-modal, and actually showing). */
function dialogShowing(): boolean {
  if (typeof document === "undefined") return false;
  for (const el of document.querySelectorAll('[role="dialog"], [aria-modal="true"]')) {
    if ((el as HTMLElement).getClientRects().length > 0) return true;
  }
  return false;
}

/** Looks for the next turn in a moment, not at once: everything asking at the same time (several popups at app
    open, or a popup and the menu the player just opened) is in line first, so the order is right. */
const SETTLE_MS = 50;
function schedule(ms = SETTLE_MS) {
  if (retry) clearTimeout(retry);
  retry = setTimeout(pump, ms);
}

/** Gives the next turn if the screen is clear; otherwise looks again shortly. */
function pump() {
  if (retry) { clearTimeout(retry); retry = null; }
  if (current || !queue.size) return;
  const now = Date.now();
  if (busy.size || now < gapUntil || dialogShowing()) {
    schedule(Math.max(250, gapUntil - now));
    return;
  }
  let next: Ask | null = null;
  for (const a of queue.values()) {
    if (held(a)) continue;
    if (!next || a.priority < next.priority || (a.priority === next.priority && a.at < next.at)) next = a;
  }
  if (!next) return;
  queue.delete(next.id);
  current = next.id;
  notify();
}

// A new player's first two days (the retention review, 2026-12-08, and the owner, 2026-12-09: "spread the popups over
// the first 2 days"). Day 1: until they've worked a shift, everything that isn't urgent waits in line; after it, only
// what Day 1 is about (their home: the daily reward, the home tour, decorating, and the top players to follow (owner, 2026-12-09); and real people: a knock, a
// message, a friend request). Day 2 brings the rest, in order, as before: nothing is dropped, it waits its turn a day.
const DAY_TWO = new Set([
  "goal-setup",     // the goals list
  "tour:dubai",     // the map tour
  "first-tour",     // the map's slides (jobs and things to do)
  "big-missions",   // invite friends
  "discover-intro", // things to do
  "invite-draw",    // the invite draw
  "notifications",  // turn on notifications (the app step after sign-up already offered it)
  "push-coach",
]);
/** Before the first shift, only the house (owner, 2026-12-09: "everything pertaining to his house he has to finish,
 *  then set the goal, then the first shift"): the home tour runs, then the move-in guide (app/home, not a popup),
 *  then the goals (opened by the guide), then /first-job. Everything else waits for the shift. */
const PRE_SHIFT = new Set(["tour:home", "graphics-choice"]);
/** Asked for by the player (a tour replayed from Help): shown straight away, whatever the day. */
const asked = new Set<string>();
export function askedFor(id: string) { asked.add(id); schedule(); }
function held(a: Ask): boolean {
  if (a.priority <= POPUP.urgent || asked.has(a.id)) return false;
  const c = getCitizenState().citizen;
  if (isFirstDay(c) && !firstShiftWorked()) return !PRE_SHIFT.has(a.id);
  return accountDay(c) < 1 && DAY_TWO.has(a.id);
}
// A shift ending lets the held ones through.
if (typeof window !== "undefined") window.addEventListener(FIRST_SHIFT_EVENT, () => schedule());

function request(id: string, priority: number) {
  if (current === id || queue.has(id)) return;
  queue.set(id, { id, priority, at: Date.now() });
  schedule();
}

function release(id: string) {
  queue.delete(id);
  if (current === id) {
    asked.delete(id);
    current = null;
    gapUntil = Date.now() + GAP_MS;
    notify();
  }
  schedule();
}

/**
 * A popup that opens by itself asks for its turn while `want` is true, and shows only when it gets it (the hook
 * returns true). It gives the turn back as soon as `want` goes false (closed) or it unmounts. `want` must cover
 * everything that decides whether it would show, so a turn is never held by something that isn't on screen.
 */
export function usePopupTurn(id: string, want: boolean, priority: number): boolean {
  const mine = useSyncExternalStore(subscribe, () => current === id, () => false);
  useEffect(() => {
    if (!want) { release(id); return; }
    request(id, priority);
    return () => release(id);
  }, [id, want, priority]);
  return want && mine;
}

/** Something the player has open (a menu, a sheet, a game, a journey): popups wait until it's closed. */
export function useScreenBusy(active: boolean) {
  const id = useId();
  useEffect(() => {
    if (!active) return;
    busy.add(id);
    return () => { busy.delete(id); schedule(); };
  }, [id, active]);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Is a popup showing or waiting, or the screen busy (for older checks that ask "is anything open?"). */
export const popupsActive = () => !!current || busy.size > 0;
