"use client";

// Life goals (src/data/life/goals.json, enforced in *_goals.sql): the player's plan in order, what each step
// needs, and claiming a goal's reward. The server decides what's done; this only reads and shows it.

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase/client";
import { refreshCitizen } from "@/lib/citizenStore";
import { reloadVisit } from "@/lib/visit";
import { paidAmount } from "@/lib/earnings";
import GOALS from "@/data/life/goals.json";

export { GOALS };
export type Goal = (typeof GOALS.goals)[number] | (typeof GOALS.tourist.goals)[number];
export type GoalStep = Goal["steps"][number] & { href?: string; action?: string };
export type GoalId = Goal["id"];
/** Two sets of goals (owner, 2026-12-09): a resident's life (a home, a job, school…) or a tourist's trip (your hotel,
 *  shopping, BLU, a yacht, the sights…). Either can be chosen, and changed later. */
export type GoalPath = "resident" | "tourist";
export interface GoalStatus {
  order: GoalId[] | null;
  setAt: string | null;
  checks: Record<string, boolean | number>;
  claimed: GoalId[];
}

const ALL: Goal[] = [...GOALS.goals, ...GOALS.tourist.goals];
export const goalOf = (id: string) => ALL.find((g) => g.id === id) as Goal | undefined;
/** The AED a goal actually pays (the game's money pays a share: lib/earnings, as claim_goal does). */
export const goalAed = (g: Pick<Goal, "id" | "aed">) => paidAmount(g.aed, `goal:${g.id}`);
export const DEFAULT_ORDER = GOALS.goals.map((g) => g.id) as GoalId[];
export const TOURIST_ORDER = GOALS.tourist.order as GoalId[];
export const orderFor = (path: GoalPath) => (path === "tourist" ? TOURIST_ORDER : DEFAULT_ORDER);
export const pinnedFor = (path: GoalPath): string[] => (path === "tourist" ? GOALS.tourist.pinned : GOALS.pinned);
/** Which goals a plan is (a tourist's starts with the hotel), or null before there's a plan. */
export const pathOf = (order: readonly string[] | null | undefined): GoalPath | null =>
  !order?.length ? null : order[0] === GOALS.tourist.pinned[0] ? "tourist" : "resident";
/** Is this player on the tourist goals? */
export const isTourist = (s: GoalStatus | null | undefined) => pathOf(s?.order) === "tourist";

/** Why an order can't be used (or null when it's fine): a home and a job first, a license before a car (residents);
 *  the hotel first (tourists). */
export function orderProblem(order: string[]): string | null {
  if (pathOf(order) === "tourist") return null;
  if (order[0] !== GOALS.pinned[0] || order[1] !== GOALS.pinned[1]) return "A home and a job come first.";
  for (const [later, first] of GOALS.after) {
    if (order.indexOf(later) < order.indexOf(first)) return `${goalOf(later)?.title} has to come after ${goalOf(first)?.title.toLowerCase()}.`;
  }
  return null;
}

export const stepDone = (s: GoalStatus | null, step: GoalStep) => !!s?.checks[step.done];
export const goalDone = (s: GoalStatus | null, g: Goal) => g.steps.every((st) => stepDone(s, st));
export const goalClaimed = (s: GoalStatus | null, id: string) => !!s?.claimed.includes(id as GoalId);
/** The goal to work on now: the first in your order you haven't claimed. */
export function currentGoal(s: GoalStatus | null): Goal | undefined {
  const order = s?.order ?? DEFAULT_ORDER;
  return order.map(goalOf).find((g): g is Goal => !!g && !goalClaimed(s, g.id));
}
/** How far through your Dubai story you are: steps done across every goal (claimed goals count in full). */
export function lifeProgress(s: GoalStatus | null) {
  let done = 0, all = 0;
  const mine = (s?.order ?? DEFAULT_ORDER).map(goalOf).filter((g): g is Goal => !!g);
  for (const g of mine) for (const st of g.steps) { all++; if (goalClaimed(s, g.id) || stepDone(s, st)) done++; }
  return all ? done / all : 0;
}

const ERRORS: Record<string, string> = {
  bad_order: "That order doesn't work: a home and a job first, and a license before a car.",
  not_done: "Finish every step first.",
  already_claimed: "You've already collected this one.",
  bad_goals: "That plan is missing a goal. Try again.",
};
const friendly = (m: string) => ERRORS[Object.keys(ERRORS).find((k) => m.includes(k)) ?? ""] ?? "Something went wrong. Try again.";

/** Shared across the app: one fetch, every card and screen sees the same status. */
let cache: GoalStatus | null = null;
const listeners = new Set<() => void>();
let inflight: Promise<void> | null = null;
export function reloadGoals() {
  inflight ??= (async () => {
    const { data } = await supabase().rpc("goal_status");
    if (data) { cache = data as GoalStatus; listeners.forEach((l) => l()); }
    inflight = null;
  })();
  return inflight;
}

export function useGoals(me: string | null | undefined) {
  // The server never has it, so the first render matches; then the shared copy.
  const status = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => cache, () => null);
  useEffect(() => {
    if (!me) return;
    const t = setTimeout(() => void reloadGoals(), 0);
    // Steps get done all over the game: look again when you come back to the tab, and every minute.
    const again = () => { if (document.visibilityState === "visible") void reloadGoals(); };
    document.addEventListener("visibilitychange", again);
    const every = setInterval(again, 60000);
    return () => { clearTimeout(t); clearInterval(every); document.removeEventListener("visibilitychange", again); };
  }, [me]);
  return { status, reload: useCallback(() => reloadGoals(), []) };
}

export async function setGoals(order: string[]) {
  const { error } = await supabase().rpc("set_goals", { p_order: order });
  if (error) return { error: friendly(error.message) };
  // Tourist goals start a visit; resident goals end it.
  void reloadVisit();
  await reloadGoals();
  return {};
}
export async function claimGoal(id: string) {
  const { data, error } = await supabase().rpc("claim_goal", { p_goal: id });
  if (error) return { error: friendly(error.message) };
  void refreshCitizen();
  await reloadGoals();
  // What reached the wallet (the server reports the goal's amount before the game's share).
  const r = data as { aed: number; xp: number };
  return { data: { ...r, aed: paidAmount(r.aed, `goal:${id}`) } };
}

/** A board job's monthly pay (paid weekly, on Fridays). */
export const monthlyPay = (weekly: number) => Math.round((weekly * 52) / 12 / 100) * 100;
/** Whether you meet a job's requirement, from your goal checks (the server checks again when you apply). */
export function qualifiesFor(requirement: string, s: GoalStatus | null): boolean | null {
  if (requirement === "none") return true;
  if (!s) return null;
  const key = requirement === "course" ? "graduated" : requirement === "degree" ? "degree" : "licence";
  return !!s.checks[key];
}
/** What to study for a job you don't qualify for: a link and its name. */
export function studyFor(title: string): { href: string; label: string } | null {
  const c = (GOALS.careers as Record<string, { course?: string; href?: string; label: string } | string>)[title];
  if (!c || typeof c === "string") return null;
  return { href: c.course ? `/academics/course/${c.course}` : c.href ?? "/academics", label: c.label };
}
