"use client";

// A tourist's visit (src/data/life/visas.json "visit"; the database: *_tourist_goals.sql): 30 days from choosing the
// tourist goals. Near the end, or after it, extend it by 30 days (a fee, plus a fine for each day overstayed), or
// become a resident (choose resident goals: the visit ends).

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase/client";
import { refreshCitizen } from "@/lib/citizenStore";
import VISAS from "@/data/life/visas.json";

export const VISIT = VISAS.visit;
/** AED for each day a visit is overstayed (added to the extension fee). */
export const FINE_PER_DAY = VISAS.overstayFinePerDay;
export interface Visit { startedAt: string; until: string; extensions: number; daysLeft: number; canExtend: boolean; fee: number }

let cache: Visit | null | undefined;
const subs = new Set<() => void>();
let inflight: Promise<void> | null = null;
export function reloadVisit() {
  inflight ??= (async () => {
    const { data, error } = await supabase().rpc("visit_status");
    if (!error) { cache = (data as Visit | null) ?? null; subs.forEach((f) => f()); }
    inflight = null;
  })();
  return inflight;
}

/** Your visit (null for a resident, undefined while loading). */
export function useVisit(me: string | null | undefined) {
  const visit = useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => cache, () => undefined);
  useEffect(() => {
    if (!me) return;
    const t = setTimeout(() => void reloadVisit(), 0);
    return () => clearTimeout(t);
  }, [me]);
  return { visit, reload: useCallback(() => reloadVisit(), []) };
}

const ERR: Record<string, string> = {
  too_early: `You can extend your visit from ${VISAS.visit.opensDaysBefore} days before it ends.`,
  not_a_tourist: "You live here: there's no visit to extend.",
  insufficient_funds: "You don't have enough AED for the extension.",
};
export async function extendVisit(): Promise<{ error?: string }> {
  const { data, error } = await supabase().rpc("extend_visit");
  if (error) return { error: ERR[Object.keys(ERR).find((k) => error.message.includes(k)) ?? ""] ?? "Something went wrong. Try again." };
  cache = data as Visit;
  subs.forEach((f) => f());
  void refreshCitizen();
  return {};
}
