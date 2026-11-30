"use client";

import { NewYearLive } from "@/components/newyear3d/NewYearLive";

export function NewYearDemo({ city, at }: { city?: "dubai" | "abu-dhabi" | "doha"; at?: "midnight" | "open" }) {
  return <NewYearLive demo={{ city, at }} />;
}
