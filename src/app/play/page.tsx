"use client";

// The Play tab (bottom bar): src/components/engagement/PlayHub.tsx.

import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { PlayHub } from "@/components/engagement/PlayHub";

export default function PlayPage() {
  const { citizen } = useRequireCitizen();
  return (
    <main className="relative min-h-[100dvh] bg-slate-950 text-white pb-32">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-violet-600/30 to-transparent pointer-events-none" />
      {citizen && <PlayHub />}
      <BottomNav />
    </main>
  );
}
