"use client";

// Dune Bash (src/components/dune3d/DuneBash.tsx): drive the desert, level after level.
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { DuneBash } from "@/components/dune3d/DuneBash";
import { markPlaySeen } from "@/components/engagement/PlaySheet";
import { useEffect } from "react";

export default function DunePage() {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  useEffect(() => { markPlaySeen("dune"); }, []);
  if (!citizen?.id) return <main className="fixed inset-0 bg-slate-950" />;
  return <DuneBash onClose={() => router.push("/play")} />;
}
