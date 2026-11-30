"use client";

// Gold Souk Match (src/components/match3d/SoukMatch.tsx): match gold, pearls and gems, level after level.
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { SoukMatch } from "@/components/match3d/SoukMatch";
import { markPlaySeen } from "@/components/engagement/PlaySheet";
import { useEffect } from "react";

export default function MatchPage() {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  useEffect(() => { markPlaySeen("match"); }, []);
  if (!citizen?.id) return <main className="fixed inset-0 bg-slate-950" />;
  return <SoukMatch onClose={() => router.push("/play")} />;
}
