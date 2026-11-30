"use client";

import { useMemo } from "react";
import { DuneBash } from "@/components/dune3d/DuneBash";

export function DuneDemo({ level }: { level: number }) {
  const demo = useMemo(() => ({ level }), [level]);
  return <DuneBash demo={demo} onClose={() => history.back()} />;
}
