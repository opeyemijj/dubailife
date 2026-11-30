"use client";

import { KarakRush } from "@/components/cafe3d/KarakRush";

export function KarakDemo({ day }: { day: number }) {
  return <KarakRush demo={{ day }} onClose={() => history.back()} />;
}
