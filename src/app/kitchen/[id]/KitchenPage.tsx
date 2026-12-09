"use client";

import { useEffect, useState } from "react";
import { FirstShiftNext } from "@/components/onboarding/FirstShiftNext";
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { KitchenRush, type KitchenId } from "@/components/counter/KitchenRush";
import { markPlaySeen } from "@/components/engagement/PlaySheet";

export function KitchenPage({ id, first = false }: { id: KitchenId; first?: boolean }) {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  const [done, setDone] = useState(false);
  useEffect(() => { markPlaySeen(id); }, [id]);
  if (!citizen?.id) return <main className="fixed inset-0 bg-slate-950" />;
  // A new player's first shift (from /first-job, ?first=1) ends with the call to explore Dubai (or go home).
  if (done) return <main className="fixed inset-0 bg-slate-950"><FirstShiftNext /></main>;
  // Otherwise back to wherever you came from (the restaurant on the map, or Play).
  return <KitchenRush kitchen={id} onClose={() => (first ? setDone(true) : history.length > 1 ? router.back() : router.push("/play"))} />;
}
