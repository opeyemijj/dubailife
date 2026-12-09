"use client";

// The screens every levelled game shares: your lives (and when the next one comes back), the level map, the boosters
// you take into a level, "keep going?" after a fail, out of lives, and where the money went at the end. Each game
// passes its own colours (`tone`).

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useMoney } from "@/lib/money";
import { LG, boostersOf, type LevelGame, type LevelState } from "@/lib/levelGames";

export interface Tone { panel: string; accent: string; accentText: string; node: string }

function useNow(every = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
}
const mmss = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

export function LivesPill({ lives, max, nextAt }: { lives: number; max: number; nextAt: string | null }) {
  const now = useNow();
  const left = nextAt ? Date.parse(nextAt) - now : 0;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-black/40 px-2.5 py-1 text-xs font-black">
      <span className="text-rose-400">❤️</span> {lives}/{max}
      {lives < max && nextAt && left > 0 && <span className="text-white/60 font-bold">· +1 in {mmss(left)}</span>}
    </span>
  );
}

/** The level map: a winding path of levels, stars on the ones you've beaten, a chest every chest.every levels, and an
 *  area name every `areaEvery` levels. Opens scrolled to your level. */
export function LevelMap({ state, onPick, tone, areas, areaEvery = 20 }: {
  state: LevelState; onPick: (level: number) => void; tone: Tone; areas: string[]; areaEvery?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const top = state.level + 6;
  const levels = Array.from({ length: top }, (_, i) => top - i);
  useEffect(() => { ref.current?.querySelector("[data-current]")?.scrollIntoView({ block: "center" }); }, [state.level]);
  return (
    <div ref={ref} className="relative max-h-[44dvh] overflow-y-auto rounded-3xl bg-black/25 px-4 py-3">
      {levels.map((n) => {
        const st = state.stars[String(n)] ?? 0, cur = n === state.level, locked = n > state.level;
        const x = Math.sin(n * 0.9) * 34;
        const area = (n - 1) % areaEvery === 0 ? areas[Math.floor((n - 1) / areaEvery) % areas.length] : null;
        const chest = n % LG.chest.every === 0;
        return (
          <div key={n}>
            <div className="flex justify-center py-1.5" style={{ transform: `translateX(${x}%)` }}>
              <button disabled={locked} onClick={() => onPick(n)} data-current={cur ? "" : undefined}
                className={`relative w-16 h-16 rounded-full flex flex-col items-center justify-center font-black shadow-lg transition-transform active:scale-90 ${
                  cur ? `${tone.accent} ${tone.accentText} ring-4 ring-white/70 animate-pulse` : locked ? "bg-white/10 text-white/30" : tone.node}`}>
                <span className="text-lg leading-none">{locked && !chest ? "🔒" : n}</span>
                {st > 0 && <span className="text-[10px] leading-none mt-0.5">{"⭐".repeat(st)}</span>}
                {chest && <span className="absolute -right-2 -top-2 text-xl">{n < state.level || state.chests >= n / LG.chest.every ? "📭" : "🎁"}</span>}
              </button>
            </div>
            {area && <p className="text-center text-[11px] font-black uppercase tracking-wider text-white/50 py-1">— {area} —</p>}
          </div>
        );
      })}
    </div>
  );
}

export function BoosterPicker({ game, owned, picked, onToggle, balance }: { game: LevelGame; owned: Record<string, number>; picked: string[]; onToggle: (id: string) => void; balance: number }) {
  const money = useMoney();
  return (
    <div className="grid grid-cols-3 gap-2">
      {boostersOf(game).map((b) => {
        const have = owned[b.id] ?? 0, on = picked.includes(b.id), cant = !have && balance < b.aed;
        return (
          <button key={b.id} disabled={cant && !on} onClick={() => onToggle(b.id)} title={b.about}
            className={`relative rounded-2xl p-2 text-center transition-transform active:scale-95 ${on ? "bg-white text-slate-900 ring-2 ring-amber-300" : "bg-white/10"} disabled:opacity-40`}>
            {on && <span className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-emerald-500 text-white text-[11px] flex items-center justify-center">✓</span>}
            <span className="block text-2xl leading-none">{b.icon}</span>
            <span className="block text-[11px] font-black mt-1 leading-tight">{b.name}</span>
            <span className={`block text-[10px] font-bold mt-0.5 ${on ? "text-slate-500" : "text-white/60"}`}>{have ? `You have ${have}` : money(b.aed)}</span>
          </button>
        );
      })}
    </div>
  );
}

export function GetAed({ need, balance }: { need: number; balance: number }) {
  const money = useMoney();
  if (balance >= need) return null;
  return (
    <Link href="/wallet" className="block w-full rounded-2xl bg-emerald-500 text-emerald-950 text-center py-3 text-sm font-black">
      💳 You need {money(need - balance)} more · Get AED
    </Link>
  );
}

export function OutOfLives({ game, nextAt, balance, onRefill, onBack, tone }: { game: LevelGame; nextAt: string | null; balance: number; onRefill: () => void; onBack: () => void; tone: Tone }) {
  const money = useMoney();
  const now = useNow();
  void game;
  return (
    <div className="space-y-3 text-center">
      <p className="text-6xl">💔</p>
      <h2 className="text-2xl font-black">Out of lives</h2>
      <p className="text-sm text-white/70">{nextAt ? `Next life in ${mmss(Date.parse(nextAt) - now)}.` : "A life comes back soon."} Or get all {LG.lives.max} back now.</p>
      <button disabled={balance < LG.lives.refillAed} onClick={onRefill} className={`w-full h-14 rounded-2xl ${tone.accent} ${tone.accentText} text-lg font-black disabled:opacity-40`}>❤️ Refill · {money(LG.lives.refillAed)}</button>
      <GetAed need={LG.lives.refillAed} balance={balance} />
      <button onClick={onBack} className="w-full text-sm font-bold text-white/50">Wait</button>
    </div>
  );
}

/** After a fail: keep going for AED (more moves or more time), or give up. Counts down from 10. */
/** Offer overtime only when the player is this close to the target (a share of it): far off, it's just an upsell. */
export const NEAR_TARGET = 0.85;

export function ContinueOffer({ what, price, balance, onContinue, onGiveUp, losing, tone, busy, title = "Keep going?" }: {
  /** "So close!" only where it's true (the counter kitchens offer it within NEAR_TARGET of the target). */
  title?: string;
  what: string; price: number; balance: number; onContinue: () => void; onGiveUp: () => void; losing: string; tone: Tone; busy?: boolean;
}) {
  const money = useMoney();
  const [left, setLeft] = useState(10);
  const giveUp = useRef(onGiveUp);
  useEffect(() => { giveUp.current = onGiveUp; });
  useEffect(() => {
    const t = setInterval(() => setLeft((n) => { if (n <= 1) { clearInterval(t); setTimeout(() => giveUp.current(), 0); return 0; } return n - 1; }), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="space-y-3 text-center">
      <p className="text-5xl">😬</p>
      <h2 className="text-2xl font-black">{title}</h2>
      <p className="text-sm text-white/75">Give up now and you lose {losing}.</p>
      <button disabled={busy || balance < price} onClick={onContinue} className={`w-full h-16 rounded-2xl ${tone.accent} ${tone.accentText} text-lg font-black disabled:opacity-40`}>
        {what} · {money(price)} <span className="opacity-60">({left})</span>
      </button>
      <GetAed need={price} balance={balance} />
      <button onClick={onGiveUp} className="w-full text-sm font-bold text-white/50">Give up</button>
    </div>
  );
}

/** Where the money went: each line in or out, and the total. */
export function MoneyLines({ lines, net }: { lines: Array<{ label: string; aed: number }>; net: number }) {
  const money = useMoney();
  return (
    <div className="rounded-2xl bg-black/25 p-3 space-y-1 text-sm">
      {lines.filter((l) => l.aed).map((l) => (
        <div key={l.label} className="flex justify-between"><span className="text-white/70">{l.label}</span><span className={`font-black tabular-nums ${l.aed > 0 ? "text-emerald-300" : "text-rose-300"}`}>{l.aed > 0 ? "+" : "−"}{money(Math.abs(l.aed))}</span></div>
      ))}
      <div className="flex justify-between border-t border-white/10 pt-1 mt-1 text-base"><span className="font-black">{net >= 0 ? "You made" : "You lost"}</span><span className={`font-black tabular-nums ${net >= 0 ? "text-emerald-300" : "text-rose-300"}`}>{money(Math.abs(net))}</span></div>
    </div>
  );
}
