"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { KitchenRush, type KitchenId } from "@/components/kitchen3d/KitchenRush";
import { markPlaySeen } from "@/components/engagement/PlaySheet";

export function KitchenPage({ id }: { id: KitchenId }) {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  useEffect(() => { markPlaySeen(id); }, [id]);
  if (!citizen?.id) return <main className="fixed inset-0 bg-slate-950" />;
  // Back to wherever you came from (the restaurant on the map, or Play).
  return <KitchenRush kitchen={id} onClose={() => (history.length > 1 ? router.back() : router.push("/play"))} />;
}
