// What things cost in the city: the price lists in src/data hold base prices, and everything a player buys costs
// priceX times that (src/data/economy/cost-of-living.json: Dubai, Abu Dhabi and Doha are expensive). Read prices
// through here so what's shown is what's charged; the database applies the same number (public.price_x()).

import COL from "@/data/economy/cost-of-living.json";
import RAW_APPS from "@/data/phone/apps.json";

export const PRICE_X: number = COL.priceX;

/** A base price as players pay it. */
export const cost = (base: number) => Math.round(base * PRICE_X);
/** A small price (fares, per-km rates) kept to the fils. */
export const costExact = (base: number) => Math.round(base * PRICE_X * 100) / 100;

/** A copy of a price list with the named money fields (anywhere in it) at today's prices. */
export function priced<T>(data: T, keys: readonly string[]): T {
  const want = new Set(keys);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = want.has(k) && typeof x === "number" ? cost(x) : walk(x);
      return out;
    }
    return v;
  };
  return walk(data) as T;
}

/** The phone's food, grocery and ride apps (src/data/phone/apps.json) at today's prices. */
export const APPS = priced(RAW_APPS, ["price", "deliveryFee"]);
