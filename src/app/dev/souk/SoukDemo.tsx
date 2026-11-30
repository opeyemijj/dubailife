"use client";

import { SoukWalk, type SoukWorld } from "@/components/souk3d/SoukWalk";
import type { Souk } from "@/lib/playloops";

const SOUK: Souk = {
  open: [
    { id: 1, item: "tag:shop:gold", serial: null, price: 9500000, seller: "amira", mine: false },
    { id: 2, item: "frame:shop:royal", serial: null, price: 2100000, seller: "khalid", mine: false },
    { id: 3, item: "emote:shop:dabke", serial: null, price: 2300000, seller: "sara", mine: false },
    { id: 4, item: "paint:shop:candy", serial: null, price: 2000000, seller: "omar", mine: false },
    { id: 5, item: "title:shop:brunch", serial: null, price: 1800000, seller: "lina", mine: false },
  ],
  sales: [], mine: [], trades: [], feePct: 30,
};
const WORLD: SoukWorld = {
  day: 20787, lamps: [],
  merchants: [
    { id: "saif", item: "frame:shop:emerald", price: 5200000, ask: 5980000, counter: null, patience: 4, state: null, paid: null, session: null },
    { id: "mariam", item: "title:shop:yacht", price: 4500000, ask: 5175000, counter: null, patience: 3, state: null, paid: null, session: null },
    { id: "rashid", item: "tag:shop:neon", price: 4800000, ask: 5520000, counter: null, patience: 5, state: null, paid: null, session: null },
  ],
};

export function SoukDemo() {
  return <SoukWalk demo souk={SOUK} world={WORLD} onList={() => {}} onSell={() => {}} onReload={() => {}} />;
}
