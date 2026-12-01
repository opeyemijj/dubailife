"use client";

// Small tips for new players (src/data/guide/tips.json): the first time you open a screen, one card says what it's for
// and what to do. Pages get a card above the bottom bar (TipHost, waiting its turn behind other popups); phone apps
// get one at the top of the app (InlineTip). Players in their first `newDays` days see them; anyone can turn them on
// or off in Me → Help. Which you've seen is kept on this device (a convenience; nothing depends on it).

import { useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import TIPS from "@/data/guide/tips.json";
import { useCitizen } from "@/lib/citizenStore";
import { goFeature } from "@/lib/featureGo";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { gameAudio } from "@/utils/gameAudio";
import { useTourRunning } from "@/components/guide/Walkthrough";

interface Tip { id: string; where: string; icon: string; title: string; text: string; cta?: string; go?: string }
const ALL = TIPS.tips as Tip[];
const SEEN = "dl-tips-seen", MODE = "dl-tips";
const listeners = new Set<() => void>();
const sub = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const read = (k: string) => { try { return localStorage.getItem(k) ?? ""; } catch { return ""; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } listeners.forEach((l) => l()); };

const seenSnap = () => read(SEEN);
/** Now (outside render's purity check: the tip window is days long). */
const clock = () => Date.now();
const modeSnap = () => read(MODE);
function markSeen(id: string) { const s = new Set(read(SEEN).split(",").filter(Boolean)); s.add(id); write(SEEN, [...s].join(",")); }
/** Count these places' tips as seen (a walkthrough has just shown them round). */
export function markTipsSeen(wheres: string[]) {
  const s = new Set(read(SEEN).split(",").filter(Boolean));
  for (const t of ALL) if (wheres.includes(t.where)) s.add(t.id);
  write(SEEN, [...s].join(","));
}
/** Turn tips on (from the start again) or off. */
export function setTipsOn(on: boolean) { write(MODE, on ? "on" : "off"); if (on) write(SEEN, ""); }

/** Are tips showing for you: new players unless turned off, anyone who turned them on. */
function useShowTips(): boolean {
  const { citizen } = useCitizen();
  const mode = useSyncExternalStore(sub, modeSnap, () => "off");
  if (mode === "off") return false;
  if (mode === "on") return true;
  const joined = citizen?.createdAt ? Date.parse(citizen.createdAt) : NaN;
  return Number.isFinite(joined) && clock() - joined < TIPS.newDays * 86_400_000;
}
export function useTipsOn(): boolean { return useShowTips(); }

function useUnseen(match: (t: Tip) => boolean): Tip | null {
  const seen = useSyncExternalStore(sub, seenSnap, () => "*");
  if (seen === "*") return null;
  const s = new Set(seen.split(","));
  return ALL.find((t) => match(t) && !s.has(t.id)) ?? null;
}

function Card({ tip, onDone, dark }: { tip: Tip; onDone: () => void; dark?: boolean }) {
  const router = useRouter();
  const { citizen } = useCitizen();
  return (
    <div className={`rounded-2xl p-3 shadow-xl border flex gap-3 ${dark ? "bg-slate-950/90 border-white/15 text-white" : "bg-white border-amber-200 text-slate-900"}`}>
      <span className="text-2xl leading-none mt-0.5">{tip.icon}</span>
      <div className="flex-1 min-w-0">
        <p className="text-[11px] font-black uppercase tracking-widest text-amber-500">💡 Tip</p>
        <p className="font-black leading-tight">{tip.title}</p>
        <p className={`text-sm leading-snug mt-0.5 ${dark ? "text-white/80" : "text-slate-600"}`}>{tip.text}</p>
        <div className="mt-2 flex items-center gap-2">
          <button onClick={() => { gameAudio.playClickSound(); onDone(); }} className="h-8 px-4 rounded-full bg-amber-400 text-amber-950 text-xs font-black">Got it</button>
          {tip.cta && tip.go && <button onClick={() => { onDone(); void goFeature(tip.go!, router.push, citizen?.username); }} className={`h-8 px-3 rounded-full text-xs font-black ${dark ? "bg-white/10" : "bg-slate-100"}`}>{tip.cta} ›</button>}
          <button onClick={() => { setTipsOn(false); onDone(); }} className={`ml-auto text-[11px] font-bold ${dark ? "text-white/50" : "text-slate-400"}`}>No more tips</button>
        </div>
      </div>
    </div>
  );
}

/** Pages: the first time you open one, its tip (above the bottom bar), when nothing else is showing. */
export function TipHost() {
  const path = usePathname() ?? "";
  const on = useShowTips();
  const tip = useUnseen((t) => !t.where.startsWith("phone:") && (path === t.where || path.startsWith(t.where + "/") || path.startsWith(t.where + "?")));
  const touring = useTourRunning();
  const want = on && !touring && !!tip && !path.startsWith("/dev") && !path.startsWith("/admin");
  const turn = usePopupTurn(`tip:${tip?.id ?? ""}`, want, POPUP.hint);
  if (!want || !turn || !tip) return null;
  return (
    <div className="fixed z-[150] inset-x-3 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.5rem)] flex justify-center pointer-events-none">
      <div className="w-full max-w-md pointer-events-auto animate-[sheetUp_0.25s_ease-out]"><Card tip={tip} onDone={() => markSeen(tip.id)} /></div>
    </div>
  );
}

/** Phone apps: the tip at the top of the app, the first time you open it. */
export function InlineTip({ app, dark }: { app: string; dark?: boolean }) {
  const on = useShowTips();
  const tip = useUnseen((t) => t.where === `phone:${app}`);
  const touring = useTourRunning();
  if (!on || touring || !tip) return null;
  return <div className="px-3 pt-2"><Card tip={tip} dark={dark} onDone={() => markSeen(tip.id)} /></div>;
}
