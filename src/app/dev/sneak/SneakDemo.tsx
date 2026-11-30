"use client";

import { SneakIn } from "@/components/crash3d/SneakIn";

export function SneakDemo({ guards }: { guards: number }) {
  return <SneakIn demo={{ guards }} targetId="demo" targetName="friend" onClose={() => history.back()} />;
}
