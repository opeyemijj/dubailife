"use client";

// What the database can do yet. The app can go live before a migration has been run; a feature that needs one
// asks here first and stays out of the way (or falls back to the old way) until it's there. Each is checked once
// per visit, by calling a function the migration adds: "function not found" means not yet.
//   tourist – 20270309001100_tourist_goals.sql (the Standard room, tourist goals, the visit)
//   pushes  – 20270309001200_two_player_push.sql (the database pushes every two-player action)
//   verify  – 20270309001400_verify_email_reward.sql (AED 5,000 for verifying; draw friends count once verified)

import { useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase/client";

type Feature = "tourist" | "pushes" | "verify";
const PROBE: Record<Feature, string> = { tourist: "visit_rule", pushes: "push_who", verify: "verify_reward_rule" };
const known: Partial<Record<Feature, boolean>> = {};
const asking: Partial<Record<Feature, Promise<boolean>>> = {};
const subs = new Set<() => void>();

/** Missing function (PostgREST PGRST202, or Postgres 42883): the migration hasn't been run. */
const missing = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "PGRST202" || e.code === "42883" || /could not find the function|does not exist/i.test(e.message ?? ""));

export function serverHas(f: Feature): Promise<boolean> {
  if (known[f] !== undefined) return Promise.resolve(known[f]!);
  asking[f] ??= (async () => {
    const args = f === "pushes" ? { p_user: "00000000-0000-0000-0000-000000000000" } : {};
    const { error } = await supabase().rpc(PROBE[f], args);
    // Anything but "not found" (a permission error, say) means it's there.
    known[f] = !missing(error);
    subs.forEach((l) => l());
    return known[f]!;
  })();
  return asking[f]!;
}

/** Whether the database has it (false until checked, so nothing shows that might not work). */
export function useServerHas(f: Feature): boolean {
  return useSyncExternalStore(
    (l) => { subs.add(l); void serverHas(f); return () => { subs.delete(l); }; },
    () => known[f] === true,
    () => false,
  );
}
