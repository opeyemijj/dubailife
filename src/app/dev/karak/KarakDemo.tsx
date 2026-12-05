"use client";

import { KarakRush } from "@/components/counter/KarakRush";

export function KarakDemo({ day }: { day: number }) {
  return <KarakRush demo={{ day }} onClose={() => history.back()} />;
}
