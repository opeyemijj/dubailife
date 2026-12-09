"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { KitchenRush, type KitchenId } from "@/components/counter/KitchenRush";
import { markPlaySeen } from "@/components/engagement/PlaySheet";

export function KitchenPage({ id, first = false }: { id: KitchenId; first?: boolean }) {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  useEffect(() => { markPlaySeen(id); }, [id]);
  if (!citizen?.id) return <main className="fixed inset-0 bg-slate-950" />;
  // Back to wherever you came from (the restaurant on the map, or Play); a new player's first shift (from
  // /first-job, ?first=1) goes home, where Day 1 carries on (decorating, the home tour, the daily reward).
  return <KitchenRush kitchen={id} onClose={() => (first ? router.push("/home") : history.length > 1 ? router.back() : router.push("/play"))} />;
}
