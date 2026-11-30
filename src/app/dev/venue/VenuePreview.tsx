"use client";

import { useEffect, useMemo, useState } from "react";
import { InteriorScene, type WalkTarget } from "@/components/interior/InteriorScene";
import { buildPlan } from "@/components/interior/layouts";
import { getPlace } from "@/lib/city/places";
import { crowdSnapshot } from "@/lib/crowd";
import type { Peer } from "@/lib/room";
import "@/lib/city/cities";

export function VenuePreview({ place, index, eye = false, walk = false }: { place: string; index: number; eye?: boolean; walk?: boolean }) {
  const venue = useMemo(() => getPlace(place)?.venues[index] ?? null, [place, index]);
  const plan = useMemo(() => (venue ? buildPlan(venue) : null), [venue]);
  // ?walk=1: another player stands halfway between the door and a spot you then walk to (collision check).
  const [walkTo, setWalkTo] = useState<WalkTarget | null>(null);
  const test = useMemo(() => {
    if (!walk || !plan) return null;
    const [ex, ez] = plan.entrance, to: [number, number] = [ex, ez - 4];
    const peer: Peer = { userId: "test-peer", username: "standing", name: "Standing", x: ex, z: ez - 2, animation: "idle", look: { gender: "woman" } };
    return { to, peer };
  }, [walk, plan]);
  useEffect(() => {
    if (!test) return;
    (window as unknown as { __CROWD: unknown }).__CROWD = crowdSnapshot;
    const t = setTimeout(() => setWalkTo({ point: test.to, key: 1 }), 2500);
    return () => clearTimeout(t);
  }, [test]);
  if (!venue || !plan) return <main className="p-6">No venue {index} at {place}.</main>;
  return (
    <main className="fixed inset-0">
      <InteriorScene venue={venue} plan={plan} look={{ gender: "man" }} playerAnimation="idle" walkTo={walkTo} onArrive={() => {}}
        onStation={() => {}} onStaff={() => {}} staffAnimation="idle" served={[]} deliveries={[]} onPlaced={() => {}} onDeliveryDone={() => {}}
        peers={test ? [test.peer] : []} eye={eye} />
      <p id="venue-label" className="absolute top-2 left-2 rounded bg-black/70 text-white text-xs font-bold px-2 py-1">{place} · {venue.name} · {venue.layout}</p>
    </main>
  );
}
