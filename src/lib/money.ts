"use client";

// One money, game AED, shown in the currency of the city you're in (src/data/city/currencies.json): in Doha a balance of
// AED 1,000,000 shows as QAR 990,000. Display only: everything is stored and charged in AED.

import { useCurrentCity } from "@/lib/city/presence";
import type { CityId } from "@/lib/city/cities";
import CURRENCIES from "@/data/city/currencies.json";

type Cur = { code: string; rate: number };
const table = CURRENCIES as unknown as Record<CityId, Cur>;
export const currencyOf = (city: CityId | null | undefined): Cur => (city && table[city]) || { code: "AED", rate: 1 };

/** "1.5M", "250k", "900". */
export function short(n: number): string {
  const a = Math.abs(n), s = n < 0 ? "-" : "";
  if (a >= 1_000_000_000) return `${s}${+(a / 1_000_000_000).toFixed(1)}B`;
  if (a >= 1_000_000) return `${s}${+(a / 1_000_000).toFixed(1)}M`;
  // One decimal under 100k, so AED 2,500 reads 2.5k, not 3k (the re-test, 2026-12-09).
  if (a >= 1_000) return `${s}${+(a / 1_000).toFixed(a < 100_000 ? 1 : 0)}k`;
  return `${s}${Math.round(a)}`;
}

export function formatMoney(aed: number, city?: CityId | null, opts: { full?: boolean } = {}) {
  const c = currencyOf(city);
  const v = aed * c.rate;
  return `${c.code} ${opts.full ? Math.round(v).toLocaleString() : short(v)}`;
}

/** money(1500000) → "AED 1.5M" in Dubai, "QAR 1.5M" in Doha; money(n, true) for the full number. */
export function useMoney() {
  const { city } = useCurrentCity();
  const c = currencyOf(city);
  const money = (aed: number, full = false) => formatMoney(aed, city, { full });
  return Object.assign(money, { code: c.code, rate: c.rate, city });
}
