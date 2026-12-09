"use client";
/* eslint-disable react-hooks/immutability -- the game's live state is moved outside React, as in every game here */

// Kitchen Rush: Dubai Life's own time-management cooking game at the fast-food kitchens (KFC, McDonald's:
// src/data/games/kitchens.json), on the counter kitchen every cooking game shares (CounterBoard / engine). You stand at
// the counter: drag raw food onto the cookers, cooked food onto a plate (or straight to the customer), and the plate to
// the customer. Food left on the cooker burns. Each level is a timed shift with a coin target (1–3 stars); levels add
// dishes, customers and bigger orders. The money is the level games' (src/lib/levelGames.ts, LevelShell): a paid level
// costs its entry, pays out when you make the target, and every burnt dish or customer who walks out is a mistake that
// costs AED. Pause any time; a level left mid-way can be continued for 24 hours.

import { useEffect, useMemo, useRef, useState } from "react";
import { LevelShell, type PlayProps, type SavedRun } from "@/components/levelgames/LevelShell";
import { NEAR_TARGET, type Tone } from "@/components/levelgames/LevelUI";
import type { PuzzleGame } from "@/lib/levelGames";
import { useMoney } from "@/lib/money";
import { useCitizen } from "@/lib/citizenStore";
import { gameAudio } from "@/utils/gameAudio";
import { CounterBoard, type Theme } from "./CounterBoard";
import { freshLive, loadShift, saveShift, type CounterDef, type Live, type Rules } from "./engine";
import KITCHENS from "@/data/games/kitchens.json";

export type KitchenId = keyof typeof KITCHENS.kitchens;
interface Colors { wall: string; stripe: string; counter: string; top: string; floor: string; light: string; bg: string; accent: string }
interface KitchenDef extends CounterDef { name: string; game: string; place: string; icon: string; sign: string; tagline: string; colors: Colors; areas: string[] }
export const KITCHEN = KITCHENS.kitchens as unknown as Record<KitchenId, KitchenDef>;
const LV = KITCHENS.levels, SH = KITCHENS.shift;

/** A level's shift: how long, how busy, how patient, the coin target, and what's on the menu. */
export function levelOf(k: KitchenDef, n: number) {
  const i = n - 1;
  return {
    seconds: Math.min(SH.maxSeconds, Math.round(SH.baseSeconds + SH.perLevel * i)),
    spawn: Math.max(LV.spawnMin, LV.spawnStart - LV.spawnStep * i),
    patience: Math.max(LV.patienceMin, LV.patienceStart - LV.patienceStep * i),
    target: Math.min(LV.targetMax, LV.targetStart + LV.targetStep * i),
    menu: Object.keys(k.items).filter((id) => k.items[id].dish && ((k.items[id]).from ?? 1) <= n),
  };
}
const starsOf = (coins: number, target: number) => (coins >= 2 * target ? 3 : coins * 2 >= 3 * target ? 2 : coins >= target ? 1 : 0);

function KitchenPlay({ kid, run, continues, paused, stuck, won, quit, saveKey, leave }: PlayProps & { kid: KitchenId }) {
  const k = KITCHEN[kid];
  const money = useMoney();
  const { citizen } = useCitizen();
  const L = levelOf(k, run.level);
  const calm = run.boosters.includes("calm"), tray = run.boosters.includes("tray"), insured = run.boosters.includes("insurance");
  const rules = useMemo<Rules>(() => ({
    level: run.level, seconds: L.seconds, spawn: L.spawn, menu: L.menu, seats: 4,
    patience: (n) => L.patience * (n === 3 ? 1.6 : n === 2 ? 1.3 : 1) * (calm ? 1.3 : 1),
    orderSize: (r) => (run.level >= LV.threeItemsFrom && r < 0.15 ? 3 : run.level >= LV.twoItemsFrom && r < 0.5 ? 2 : 1),
    plates: tray ? 3 : 2, plateSize: 4, cookX: 1, burnAfter: KITCHENS.burnAfter, comboSeconds: KITCHENS.comboSeconds, comboBonus: KITCHENS.comboBonus,
    tip: (v, frac) => v * (KITCHENS.tipPct / 100) * frac, fine: () => 0, waste: () => 0,
  }), [run.level, L.seconds, L.spawn, L.menu, L.patience, calm, tray]);
  // A level continued after a pause picks up where it was left.
  const [live] = useState<{ current: Live }>(() => {
    const sv = loadShift<SavedRun>(saveKey);
    return { current: sv && sv.extra.run.run === run.run ? sv.live : freshLive(k, rules) };
  });
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { if (process.env.NODE_ENV !== "production") (window as unknown as { __KITCHEN: unknown }).__KITCHEN = { live, rules, def: k }; });

  // Overtime bought after the clock ran out: more time on this shift (once per continue, also after a reload).
  const applied = useRef(continues);
  useEffect(() => {
    if (continues <= applied.current) return;
    applied.current = continues;
    const s = live.current; s.len = Math.max(s.len, s.t) + SH.continueSeconds; s.over = false; s.spawnIn = 0.5;
  }, [continues, live]);

  const save = () => saveShift<SavedRun>(saveKey, live.current, { run, continues });
  const over = () => {
    const s = live.current, stars = starsOf(s.coins, L.target), mistakes = s.lost + s.burnt;
    // Overtime is offered only when it could make the difference: within NEAR_TARGET of the target (the re-test).
    if (stars > 0) { gameAudio.sfx("win"); won(stars, mistakes); }
    else { gameAudio.sfx("lose"); if (s.coins >= L.target * NEAR_TARGET) stuck(mistakes); else quit(mistakes); }
  };
  const theme: Theme = { bg: k.colors.bg, wall: k.colors.wall, stripe: k.colors.stripe, counter: k.colors.counter, top: k.colors.top, accent: k.colors.accent, accentText: k.colors.accent === k.colors.stripe ? "#ffffff" : "#1c1917", sign: k.sign, tagline: `${k.tagline} · Level ${run.level}` };

  return (
    <CounterBoard me={citizen?.look} def={k} rules={rules} live={live} theme={theme} title={`${k.icon} ${k.name} · Level ${run.level}`} target={L.target} hints={run.level <= 3}
      paused={paused} onSave={save} onOver={over} onLeave={leave} onGiveUp={() => quit(live.current.lost + live.current.burnt)}
      status={run.paid ? (v) => {
        const m = v.lost + v.burnt;
        return <span className={m && !insured ? "text-rose-200" : "text-white/70"}>{m ? `${v.lost} walked out · ${v.burnt} burnt${insured ? " (insured)" : ` · −${money(m * run.mistake)}`}` : "No mistakes 👌"} · <span className="text-emerald-200">target pays +{money(run.reward)}</span></span>;
      } : undefined} />
  );
}

// ---------------------------------------------------------------- the game: levels around the kitchen

const TONES: Record<KitchenId, Tone> = {
  kfc: { panel: "from-red-900 to-stone-950", accent: "bg-red-500", accentText: "text-white", node: "bg-red-600 text-white" },
  mcd: { panel: "from-red-800 to-stone-950", accent: "bg-yellow-400", accentText: "text-yellow-950", node: "bg-yellow-500 text-yellow-950" },
};
function KfcPlay(p: PlayProps) { return <KitchenPlay kid="kfc" {...p} />; }
function McdPlay(p: PlayProps) { return <KitchenPlay kid="mcd" {...p} />; }
const PLAY: Record<KitchenId, React.ComponentType<PlayProps>> = { kfc: KfcPlay, mcd: McdPlay };

export function KitchenRush({ kitchen, onClose, demo, onResult }: { kitchen: KitchenId; onClose: () => void; demo?: { level: number }; onResult?: (r: { aed: number; stars: number; won: boolean }) => void }) {
  const k = KITCHEN[kitchen];
  return (
    <LevelShell game={k.game as PuzzleGame} title={`${k.name} Kitchen`} icon={k.icon} tone={TONES[kitchen]} areas={k.areas} areaEvery={10} demo={demo} onResult={onResult} onClose={onClose} Play={PLAY[kitchen]}
      describe={(n) => { const L = levelOf(k, n); const fresh = L.menu.filter((d) => (k.items[d]).from === n); return `${Math.round(L.seconds)} s shift · target ${L.target} coins · ${L.menu.length} dishes${fresh.length ? ` · NEW: ${fresh.map((d) => k.items[d].name).join(", ")}` : ""}`; }}
      rules={[
        "👆 No walking: drag the food. Raw food from its box onto a free slot of the cooker; when it's ready, onto a plate or straight to the customer. Or just tap: it goes to the obvious next place.",
        "🍽️ A combo goes on one plate (chicken, fries, a drink…), then drag the whole plate onto the customer.",
        `🔥 Take food off when it's ready: left ${KITCHENS.burnAfter} seconds, it burns. Burnt food goes in the bin. Burnt food and customers who walk out are mistakes and cost AED.`,
        "⏸ Pause any time. Leave and your shift is kept for 24 hours.",
        "💸 Quick service earns tips; serve customers back to back for a combo. ⭐ at the coin target, ⭐⭐ at 1.5×, ⭐⭐⭐ at 2×.",
      ]} />
  );
}
