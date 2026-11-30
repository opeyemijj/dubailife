"use client";

import { useMemo } from "react";
import { TrafficJam } from "@/components/jam3d/TrafficJam";

export function JamDemo({ level }: { level: number }) {
  const demo = useMemo(() => ({ level }), [level]);
  return <TrafficJam demo={demo} onClose={() => history.back()} />;
}
