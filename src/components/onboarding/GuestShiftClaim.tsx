"use client";

// A shift worked before signing up (/first-job) is paid to the new account once, and counts as their first job
// (claim_first_shift). Onboarding claims it as they go in; this also claims it anywhere else, as soon as the account
// is signed in and set up, so it isn't lost if they closed the app during the move-in or the app step (the re-test,
// 2026-12-09: the guest's job didn't carry over).

import { useEffect } from "react";
import { refreshCitizen, useCitizen } from "@/lib/citizenStore";
import { clearGuestShift, guestShift } from "@/lib/firstDay";
import { supabase } from "@/lib/supabase/client";

let claiming: Promise<number> | null = null;

/** Pays the guest shift kept on this device (once; the database refuses a second time). The AED paid, or 0. */
export function claimGuestShift(): Promise<number> {
  const shift = guestShift();
  if (!shift) return Promise.resolve(0);
  claiming ??= (async () => {
    const { data, error } = await supabase().rpc("claim_first_shift", { p_job: shift.job, p_stars: shift.stars, p_aed: Math.round(shift.aed || 0) });
    if (error) { claiming = null; return 0; }
    clearGuestShift();
    refreshCitizen();
    const aed = Number(data ?? 0);
    if (aed > 0) window.dispatchEvent(new CustomEvent("dubai:toast", { detail: `💼 Your first pay: AED ${aed.toLocaleString()}` }));
    return aed;
  })();
  return claiming;
}

export function GuestShiftClaim() {
  const { isLoggedIn } = useCitizen();
  useEffect(() => { if (isLoggedIn) void claimGuestShift(); }, [isLoggedIn]);
  return null;
}
