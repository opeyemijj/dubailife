"use client";

import { useMemo } from "react";
import { KitchenRush, type KitchenId } from "@/components/kitchen3d/KitchenRush";

export function KitchenDemo({ kitchen, level }: { kitchen: KitchenId; level: number }) {
  const demo = useMemo(() => ({ level }), [level]);
  return <KitchenRush key={kitchen} kitchen={kitchen} demo={demo} onClose={() => history.back()} />;
}
