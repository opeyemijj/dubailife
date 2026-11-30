"use client";

// Traffic Jam (src/components/jam3d/TrafficJam.tsx): clear Dubai's junctions, level after level.
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { TrafficJam } from "@/components/jam3d/TrafficJam";
import { markPlaySeen } from "@/components/engagement/PlaySheet";
import { useEffect } from "react";

export default function JamPage() {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  useEffect(() => { markPlaySeen("jam"); }, []);
  if (!citizen?.id) return <main className="fixed inset-0 bg-slate-950" />;
  return <TrafficJam onClose={() => router.push("/play")} />;
}
