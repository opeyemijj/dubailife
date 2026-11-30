"use client";

import { useMemo } from "react";
import { SoukMatch } from "@/components/match3d/SoukMatch";

export function MatchDemo({ level }: { level: number }) {
  const demo = useMemo(() => ({ level }), [level]);
  return <SoukMatch demo={demo} onClose={() => history.back()} />;
}
