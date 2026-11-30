"use client";

import { DiceBoard } from "@/components/dice3d/DiceBoard";

export function DiceDemo() {
  return <DiceBoard demo onClose={() => history.back()} />;
}
