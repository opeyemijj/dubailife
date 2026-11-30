"use client";

// The New Year live event: the Sky Show game, the city's Sky Meter, wish lanterns and the midnight countdown.
// Everything is in src/components/newyear3d/NewYearLive.tsx.

import { useRequireCitizen } from "@/lib/citizenStore";
import { NewYearLive } from "@/components/newyear3d/NewYearLive";

export default function NewYearPage() {
  const { citizen } = useRequireCitizen();
  if (!citizen) return <main className="min-h-[100dvh] bg-[#070b1f]" />;
  return <NewYearLive />;
}
