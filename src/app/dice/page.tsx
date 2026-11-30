"use client";

// Dubai Dice Board (src/components/dice3d/DiceBoard.tsx): roll round the city, build its landmarks.
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRequireCitizen } from "@/lib/citizenStore";
import { DiceBoard } from "@/components/dice3d/DiceBoard";
import { markPlaySeen } from "@/components/engagement/PlaySheet";

export default function DicePage() {
  const router = useRouter();
  const { citizen } = useRequireCitizen();
  useEffect(() => { markPlaySeen("dice"); }, []);
  if (!citizen?.id) return <main className="fixed inset-0 bg-sky-950" />;
  return <DiceBoard onClose={() => router.push("/play")} />;
}
