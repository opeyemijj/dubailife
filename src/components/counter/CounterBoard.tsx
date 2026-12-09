"use client";

// The counter kitchen's screen (rules: ./engine.ts), the same for every cooking game. One fixed view, played sideways:
// customers along the top with their order and patience, the counter with plates and the boxes in the middle, the
// cookers along the bottom where your thumbs are. Drag food where it goes (it lifts above your finger so you can see
// it, and snaps to the nearest place it can go; a wrong drop slides back), or tap for the obvious next step.
// It's drawn at 844 × 390 (a phone on its side) and scaled to fit; held upright, it's turned to fit sideways.
// Pause: the button, or leave the app (it pauses itself). The caller saves the shift so it can be continued later.

import TOURS from "@/data/guide/tours.json";
import { Walkthrough, type Tour } from "@/components/guide/Walkthrough";
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { gameAudio } from "@/utils/gameAudio";
import type { AvatarLookProps } from "@/components/avatar/roster";
import { TILL_PX } from "./CounterScene3D";
import { canPick, drop, hint, itemOf, open, parseSpot, ready, tap, tick, type CounterDef, type Live, type Result, type Rules, type Spot } from "./engine";

export interface Theme { bg: string; wall: string; stripe: string; counter: string; top: string; accent: string; accentText: string;
  /** The name over the counter, and the line under it. */
  sign: string; tagline: string }
const W = 844, H = 390;

const Scene3D = dynamic(() => import("./CounterScene3D").then((m) => m.CounterScene3D), { ssr: false });

/** How to play, pointing at the real board (src/data/guide/tours.json "games.counter"): from the pause menu. The first
 *  time on this device you learn by doing instead (the coach below): the re-test, 2026-12-09. */
const HOW_TO = TOURS.games.counter as Tour;
const HOW_TO_SEEN = "dl-tour-counter";
const howToSeen = () => { try { return localStorage.getItem(HOW_TO_SEEN) === "1"; } catch { return true; } };

export function CounterBoard({ def, rules, live, theme, title, target, hints, status, vipOf, paused, onSave, onOver, onLeave, onGiveUp, giveUpLabel = "Give up", me }: {
  def: CounterDef; rules: Rules; live: { current: Live }; theme: Theme; title: string; target: number;
  /** Show what to do next (early levels). */
  hints: boolean;
  /** An extra line under the coins (the money so far). */
  status?: (v: Live) => React.ReactNode;
  vipOf?: (id: string) => { name: string; icon: string } | undefined;
  /** Stopped from outside (a sheet over the game). */
  paused: boolean;
  onSave?: () => void; onOver: () => void; onLeave?: () => void; onGiveUp: () => void; giveUpLabel?: string;
  /** Your look, for you at the till. */
  me?: AvatarLookProps;
}) {
  const [view, setView] = useState<Live>(() => structuredClone(live.current));
  const [held, setHeld] = useState(false);
  // The walkthrough (from the pause menu): the clock waits for it.
  const [howTo, setHowTo] = useState(false);
  // Stable: the board redraws every frame, and a new callback would restart the walkthrough's step.
  const doneHowTo = useCallback(() => { try { localStorage.setItem(HOW_TO_SEEN, "1"); } catch { /* storage blocked */ } setHowTo(false); }, []);
  // The first shift on this device: learn by doing. One prompt at a time points at what to touch next and moves on
  // when you do it; the clock and the customer's patience wait until your first serve.
  const [coach, setCoach] = useState(() => typeof window !== "undefined" && !howToSeen());
  const coachRef = useRef(coach);
  useEffect(() => { coachRef.current = coach; }, [coach]);
  const [coachDone, setCoachDone] = useState(false);
  const endCoach = useCallback((served: boolean) => {
    try { localStorage.setItem(HOW_TO_SEEN, "1"); } catch { /* storage blocked */ }
    setCoach(false);
    if (served) { setCoachDone(true); setTimeout(() => setCoachDone(false), 2600); }
  }, []);
  const [vp, setVp] = useState({ w: 844, h: 390 });
  const [valid, setValid] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: Spot; key: string; x: number; y: number; ox: number; oy: number; moved: boolean; id: number } | null>(null);
  const stopped = paused || held || howTo || view.over;
  const stopRef = useRef(stopped);
  useEffect(() => { stopRef.current = stopped; }, [stopped]);

  // The screen: sideways, scaled to fit.
  useEffect(() => {
    const size = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    const first = setTimeout(size, 0);
    window.addEventListener("resize", size);
    return () => { clearTimeout(first); window.removeEventListener("resize", size); };
  }, []);
  const turned = vp.h > vp.w * 1.05;
  const aw = (turned ? vp.h : vp.w) - 8, ah = (turned ? vp.w : vp.h) - 8;
  const scale = Math.max(0.3, Math.min(aw / W, ah / H, 1.8));

  // The clock: runs only while you're playing, pauses itself when you leave the app.
  const overSent = useRef(false);
  const calls = useRef({ onSave, onOver });
  useEffect(() => { calls.current = { onSave, onOver }; });
  useEffect(() => {
    let raf = 0, last = performance.now(), shown = 0, saved = performance.now();
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const s = live.current;
      if (!stopRef.current && !s.over) {
        const ev = tick(def, rules, s, dt);
        if (ev.burnt || ev.left) gameAudio.sfx("error");
        // Coaching: the cooking runs, but the shift's clock, the customer's patience and the next customer wait.
        if (coachRef.current) {
          s.len += dt;
          const waiting = s.customers.filter((c) => c.state === "wait");
          for (const c of waiting) c.patience = Math.min(c.max, c.patience + dt);
          if (waiting.length) s.spawnIn += dt;
          if (s.served > 0) { coachRef.current = false; endCoach(true); }
        }
      }
      if (now - shown > 80) { shown = now; setView(structuredClone(s)); }
      if (now - saved > 3000 && !s.over) { saved = now; calls.current.onSave?.(); }
      if (s.over && !overSent.current) { overSent.current = true; calls.current.onOver(); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [def, rules, live, endCoach]);
  useEffect(() => { if (!view.over) overSent.current = false; }, [view.over]);
  useEffect(() => {
    const away = (e: Event) => { if (e.type === "pagehide" || document.hidden) { setHeld(true); calls.current.onSave?.(); } };
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", away);
    return () => { document.removeEventListener("visibilitychange", away); window.removeEventListener("pagehide", away); };
  }, []);

  // ---------------------------------------------------------------- drag and tap

  /** Where the lifted food sits: above the finger, "above" being the board's up. */
  const lift = useCallback((x: number, y: number) => (turned ? { x: x + 44 * scale, y } : { x, y: y - 44 * scale }), [turned, scale]);
  const targetAt = (x: number, y: number): string | null => {
    const root = board.current;
    if (!root) return null;
    let best: string | null = null, bd = Infinity;
    root.querySelectorAll<HTMLElement>("[data-drop]").forEach((el) => {
      const r = el.getBoundingClientRect(), key = el.dataset.drop!;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // Forgiving: anywhere within half its size again around it.
      if (Math.abs(x - cx) > r.width * 0.75 || Math.abs(y - cy) > r.height * 0.75) return;
      const d = Math.hypot(x - cx, y - cy);
      if (d < bd) { bd = d; best = key; }
    });
    return best;
  };
  const sound = (r: Result) => { if (r === "done") gameAudio.playCoinSound(); else if (r !== "no") gameAudio.playClickSound(); };

  const down = (e: React.PointerEvent) => {
    if (stopped) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-spot]");
    const at = el ? parseSpot(el.dataset.spot!) : null;
    if (!at) return;
    drag.current = { from: at, key: el!.dataset.spot!, x: e.clientX, y: e.clientY, ox: e.clientX, oy: e.clientY, moved: false, id: e.pointerId };
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      d.x = e.clientX; d.y = e.clientY;
      if (!d.moved && Math.hypot(d.x - d.ox, d.y - d.oy) > 8) {
        if (!canPick(def, rules, live.current, d.from)) { drag.current = null; return; }
        d.moved = true;
        const root = board.current, keys: string[] = [];
        root?.querySelectorAll<HTMLElement>("[data-drop]").forEach((el) => { const to = parseSpot(el.dataset.drop!); if (to && drop(def, rules, live.current, d.from, to, true) !== "no") keys.push(el.dataset.drop!); });
        setValid(keys);
        const g = ghost.current;
        if (g) { g.innerHTML = ghostHtml(def, live.current, d.from); g.style.transition = "none"; g.style.display = "flex"; }
      }
      if (d.moved) {
        const p = lift(d.x, d.y), g = ghost.current;
        if (g) g.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%) rotate(${turned ? 90 : 0}deg) scale(${scale * 1.15})`;
        const t = targetAt(p.x, p.y);
        setHover((h) => (h === t ? h : t));
      }
    };
    const up = (e: PointerEvent) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      const s = live.current, g = ghost.current;
      if (!d.moved) { sound(tap(def, rules, s, d.from)); setView(structuredClone(s)); return; }
      const p = lift(d.x, d.y), key = targetAt(p.x, p.y), to = key ? parseSpot(key) : null;
      const r = to ? drop(def, rules, s, d.from, to) : "no";
      setValid([]); setHover(null);
      if (r === "no") {
        if (key) gameAudio.sfx("error");
        // Slides back where it came from.
        const o = lift(d.ox, d.oy);
        if (g) { g.style.transition = "transform 160ms ease-in"; g.style.transform = `translate(${o.x}px, ${o.y}px) translate(-50%, -50%) rotate(${turned ? 90 : 0}deg) scale(${scale})`; setTimeout(() => { g.style.display = "none"; }, 170); }
      } else {
        if (g) g.style.display = "none";
        sound(r);
      }
      setView(structuredClone(s));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up); };
  });

  // ---------------------------------------------------------------- the screen

  const v = view, left = Math.max(0, Math.ceil(v.len - v.t));
  const stars = v.coins >= 2 * target ? 3 : v.coins * 2 >= 3 * target ? 2 : v.coins >= target ? 1 : 0;
  const pct = Math.min(1, v.coins / (2 * target));
  const cookers = open(def, rules.level).filter((s) => s.kind === "cook");
  const boxes = open(def, rules.level).filter((s) => s.kind !== "cook");
  const slotCount = cookers.reduce((a, s) => a + (v.cells[s.id]?.length ?? 0), 0);
  const slot = Math.max(54, Math.min(80, Math.floor((W - 24 - cookers.length * 14) / Math.max(1, slotCount + cookers.length * 0.85))));
  const step = coach ? coachStep(def, rules, v) : null;
  const ring = (key: string) => (hover === key ? "ring-4 ring-white scale-105" : valid.includes(key) ? "ring-2 ring-emerald-300" : step?.key === key ? "ring-4 ring-amber-300 animate-pulse" : "");
  const tip = hints && !coach ? hint(def, rules, v) : "";
  const popsAt = (where: string) => v.pops.filter((p) => p.where === where);

  return (
    <div className="fixed inset-0 z-[70] overflow-hidden select-none touch-none" style={{ background: theme.bg }} onPointerDown={down}>
      <div ref={board} className="absolute left-1/2 top-1/2 text-white" style={{ width: W, height: H, transform: `translate(-50%, -50%) rotate(${turned ? 90 : 0}deg) scale(${scale})` }}>
        {/* The restaurant across the counter, in 3D: the customers, and you at the till */}
        <div className="absolute inset-x-0 top-[40px] h-[136px] pointer-events-none" style={{ background: theme.wall }}>
          <Scene3D theme={theme} customers={v.customers} seats={rules.seats} w={W} h={136} me={me ?? { gender: "woman" }} />
        </div>

        {/* Top bar */}
        <div className="absolute inset-x-0 top-0 h-10 px-2 flex items-center gap-2 bg-black/60">
          <button onPointerDown={(e) => e.stopPropagation()} onClick={() => setHeld(true)} aria-label="Pause" className="w-11 h-9 rounded-xl bg-white/15 text-lg font-black">⏸</button>
          <span className="text-sm font-black whitespace-nowrap">{title}</span>
          <span className="ml-1 rounded-lg bg-black/40 px-2 py-0.5 text-sm font-black tabular-nums">⏱ {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
          <div data-tour="cb-score" className="flex-1 relative h-3.5 rounded-full bg-white/15 overflow-hidden mx-1">
            <div className="h-full bg-gradient-to-r from-amber-400 to-orange-500" style={{ width: `${pct * 100}%` }} />
            {[0.5, 0.75, 1].map((m) => <span key={m} className="absolute top-0 h-full w-0.5 bg-white/70" style={{ left: `${m * 100 - 0.5}%` }} />)}
          </div>
          <span className="text-sm font-black tabular-nums whitespace-nowrap">🪙 {v.coins}<span className="text-white/50">/{target}</span></span>
          <span className="text-sm w-14 text-right">{"⭐".repeat(stars) || "☆☆☆"}</span>
        </div>
        {status && <div className="absolute left-2 right-2 top-[152px] z-10 text-right pointer-events-none"><span className="inline-block rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-black">{status(v)}</span></div>}

        {/* Customers */}
        <div data-tour="cb-customers" className="absolute right-0 top-[44px] h-[132px] flex" style={{ left: TILL_PX }}>
          {Array.from({ length: rules.seats }, (_, seat) => {
            const c = v.customers.find((x) => x.seat === seat);
            const key = c ? `cust:${c.id}` : "";
            const vip = c?.vip ? vipOf?.(c.vip) : undefined;
            const frac = c ? Math.max(0, c.patience / c.max) : 0;
            return (
              <div key={seat} className="relative flex-1">
                {c && (
                  <div data-spot={key} data-drop={c.state === "wait" ? key : undefined} className={`absolute inset-1 rounded-3xl transition-transform ${ring(key)}`}>
                    <div className={`absolute top-2 flex flex-col gap-1 ${seat === rules.seats - 1 ? "right-[calc(50%+26px)] items-end" : "left-[calc(50%+26px)] items-start"}`}>
                      {vip && <span className="rounded-full bg-amber-400 text-amber-950 px-1.5 text-[10px] font-black whitespace-nowrap">{vip.icon} {vip.name} · VIP</span>}
                      {c.state === "wait" ? (
                        <>
                          <div className="relative rounded-2xl bg-white shadow-lg px-1.5 py-1 flex gap-0.5">
                            {c.order.map((o, i) => <span key={i} className="w-10 h-10 flex items-center justify-center text-[32px] leading-none">{itemOf(def, o).icon}</span>)}
                            <span className={`absolute ${seat === rules.seats - 1 ? "-right-1.5" : "-left-1.5"} bottom-2 w-3 h-3 rotate-45 bg-white`} />
                          </div>
                          <span className="w-full h-2 rounded-full bg-black/30 overflow-hidden"><span className={`block h-full ${frac > 0.5 ? "bg-emerald-400" : frac > 0.25 ? "bg-amber-400" : "bg-rose-500 animate-pulse"}`} style={{ width: `${frac * 100}%` }} /></span>
                        </>
                      ) : <span className="text-4xl" style={{ animation: "cb-in 300ms ease-out" }}>{c.state === "happy" ? "😋" : "😠"}</span>}
                    </div>
                  </div>
                )}
                {popsAt(`seat:${seat}`).map((p) => <Floater key={p.id} text={p.text} age={v.t - p.at} />)}
              </div>
            );
          })}
        </div>

        {/* The counter: plates, boxes, the bin */}
        <div className="absolute inset-x-0 top-[176px] h-[94px] px-2 flex items-center gap-2" style={{ background: `linear-gradient(${theme.top} 0, ${theme.top} 8px, ${theme.counter} 8px, color-mix(in srgb, ${theme.counter} 70%, black) 100%)`, boxShadow: "inset 0 10px 14px -8px rgba(0,0,0,0.45)" }}>
          {v.plates.map((p, i) => {
            const key = `plate:${i}`;
            return (
              <div key={i} data-tour={i === 0 ? "cb-plate" : undefined} data-spot={key} data-drop={key} className={`relative mt-1 w-[150px] h-[78px] rounded-[50%] border-4 border-white flex items-center justify-center gap-0.5 px-1 transition-transform ${ring(key)}`}
                style={{ background: "radial-gradient(ellipse at 50% 40%, #ffffff 0%, #f1f5f9 55%, #cbd5e1 100%)", boxShadow: "0 8px 10px -4px rgba(0,0,0,0.5), inset 0 -4px 8px rgba(0,0,0,0.12)" }}>
                {p.length === 0 && <span className="text-[11px] font-black text-slate-400">Plate {i + 1}</span>}
                {p.map((it, j) => <span key={j} className="w-[34px] h-[52px] flex items-center justify-center text-[32px] leading-none drop-shadow-[0_3px_2px_rgba(0,0,0,0.35)]">{itemOf(def, it).icon}</span>)}
              </div>
            );
          })}
          <div className="flex-1" />
          {boxes.map((st, bi) => {
            const key = `station:${st.id}`;
            return (
              <div key={st.id} data-tour={bi === 0 ? "cb-box" : undefined} data-spot={key} data-drop={st.kind === "source" ? undefined : key}
                className={`relative mt-1 w-[76px] h-[80px] rounded-2xl flex flex-col items-center justify-center shadow-lg transition-transform ${st.kind === "bin" ? "bg-slate-700" : "bg-white/90 text-slate-900"} ${ring(key)}`}>
                <span className="text-[34px] leading-none">{st.kind === "source" ? itemOf(def, st.makes!).icon : st.icon}</span>
                <span className="mt-1 text-[10px] font-black leading-tight text-center px-1">{st.label}</span>
                {popsAt(key).map((p) => <Floater key={p.id} text={p.text} age={v.t - p.at} />)}
              </div>
            );
          })}
        </div>

        {/* The cookers */}
        <div className="absolute inset-x-0 bottom-0 h-[120px] px-2 flex items-center justify-center gap-3.5" style={{ background: "linear-gradient(#94a3b8 0, #cbd5e1 6px, #64748b 7px, #475569 60%, #334155 100%)" }}>
          {cookers.map((st, ci) => (
            <div key={st.id} className="flex items-center gap-1 rounded-2xl p-1" style={{ background: "linear-gradient(#1f2937, #111827)", boxShadow: "0 6px 10px rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.15)" }}>
              <div data-tour={ci === 0 ? "cb-cooker" : undefined} data-spot={`station:${st.id}`} className={`flex flex-col items-center justify-center rounded-xl bg-amber-100 text-slate-900 shadow ${ring(`station:${st.id}`)}`} style={{ width: slot * 0.85, height: slot + 18 }}>
                <span className="leading-none" style={{ fontSize: slot * 0.5 }}>{itemOf(def, st.makes!).icon}</span>
                <span className="text-[9px] font-black leading-tight text-center mt-0.5">{st.label}</span>
              </div>
              {(v.cells[st.id] ?? []).map((c, i) => {
                const key = `cell:${st.id}:${i}`;
                const prog = c.item ? Math.min(1, (v.t - c.start) / Math.max(0.01, c.dur)) : 0;
                const isReady = !!c.item && prog >= 1 && c.item !== "burnt";
                const burn = isReady && st.burns !== false && !c.safe ? Math.min(1, (v.t - c.start - c.dur) / rules.burnAfter) : 0;
                const color = c.item === "burnt" ? "#1c1917" : !c.item ? "transparent" : prog < 1 ? "#f59e0b" : burn > 0.5 ? "#ef4444" : "#22c55e";
                const sweep = c.item === "burnt" ? 1 : prog < 1 ? prog : burn > 0 ? 1 - burn : 1;
                return (
                  <div key={i} data-tour={ci === 0 && i === 0 ? "cb-cell" : undefined} data-spot={key} data-drop={key} className={`relative rounded-full flex items-center justify-center transition-transform ${ring(key)} ${burn > 0.5 ? "animate-pulse" : ""}`}
                    style={{ width: slot, height: slot, background: `conic-gradient(${color} ${sweep * 360}deg, rgba(255,255,255,0.12) 0)` }}>
                    <div className="absolute inset-[5px] rounded-full flex items-center justify-center"
                      style={{ background: "radial-gradient(circle at 40% 35%, #52525b 0%, #27272a 55%, #09090b 100%)", boxShadow: `inset 0 3px 6px rgba(255,255,255,0.18), inset 0 -6px 10px rgba(0,0,0,0.6)${isReady && burn < 0.5 ? ", 0 0 14px 3px #fde047" : ""}` }}>
                      {c.item && <span className={`leading-none drop-shadow-[0_4px_2px_rgba(0,0,0,0.5)] ${prog < 1 ? "opacity-60 grayscale-[40%]" : ""}`} style={{ fontSize: slot * 0.5 }}>{itemOf(def, c.item).icon}</span>}
                      {!c.item && <span className="text-[10px] font-black text-white/30">empty</span>}
                    </div>
                    {isReady && <span className={`absolute -bottom-1 rounded-full px-1.5 text-[9px] font-black ${burn > 0.5 ? "bg-rose-500 text-white" : "bg-emerald-400 text-emerald-950"}`}>{burn > 0.5 ? "Burning!" : "Ready"}</span>}
                    {popsAt(key).map((p) => <Floater key={p.id} text={p.text} age={v.t - p.at} />)}
                  </div>
                );
              })}
            </div>
          ))}
        </div>

        {tip && !stopped && <p className="absolute left-2 top-[152px] z-10 max-w-[460px] pointer-events-none"><span className="inline-block rounded-full bg-black/75 px-3 py-1 text-xs font-bold">{tip}</span></p>}
        {step && !stopped && (
          <div className="absolute left-2 top-[146px] z-20 max-w-[520px] flex items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
            <span className="inline-flex items-center gap-2 rounded-2xl bg-amber-300 text-amber-950 px-3.5 py-2 text-sm font-black shadow-xl"><span className="text-xl leading-none">{step.icon}</span>{step.text}</span>
            <button onClick={() => endCoach(false)} className="rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-bold text-white/80">Skip</button>
          </div>
        )}
        {coachDone && <p className="absolute inset-x-0 top-[100px] z-20 text-center pointer-events-none"><span className="inline-block rounded-2xl bg-emerald-500 px-4 py-2 text-lg font-black shadow-xl">✅ First customer served! Now the clock is running</span></p>}
        {v.combo > 1 && v.t - v.lastServe < 1.5 && <p className="absolute inset-x-0 top-[110px] text-center text-3xl font-black text-amber-300 drop-shadow pointer-events-none animate-bounce">Combo ×{v.combo}!</p>}

        {held && !paused && (
          <div className="absolute inset-0 z-10 bg-black/70 flex items-center justify-center" onPointerDown={(e) => e.stopPropagation()}>
            <div className="w-[340px] rounded-3xl bg-slate-900 border border-white/10 p-5 space-y-3 text-center">
              <p className="text-3xl">⏸</p>
              <p className="text-xl font-black">Paused</p>
              <p className="text-xs text-white/60">The clock, the customers and the cookers have stopped. Leave and your shift is kept for 24 hours.</p>
              <button onClick={() => setHeld(false)} className="w-full h-12 rounded-2xl text-base font-black" style={{ background: theme.accent, color: theme.accentText }}>▶ Resume</button>
              <button onClick={() => { setHeld(false); setHowTo(true); }} className="w-full h-11 rounded-2xl bg-white/10 text-sm font-black">❓ How to play</button>
              {onLeave && <button onClick={() => { onSave?.(); onLeave(); }} className="w-full h-11 rounded-2xl bg-white/10 text-sm font-black">Leave · continue later</button>}
              <button onClick={() => { setHeld(false); onGiveUp(); }} className="w-full h-9 rounded-2xl text-xs font-black text-rose-300">{giveUpLabel}</button>
            </div>
          </div>
        )}
      </div>
      {howTo && <div onPointerDown={(e) => e.stopPropagation()}><Walkthrough tour={HOW_TO} onDone={doneHowTo} /></div>}
      <div ref={ghost} className="fixed left-0 top-0 z-[90] pointer-events-none items-center justify-center gap-0.5 drop-shadow-2xl" style={{ display: "none", fontSize: 40, lineHeight: 1 }} />
      <style>{"@keyframes cb-in{from{transform:translateX(60px);opacity:0}to{transform:none;opacity:1}}"}</style>
    </div>
  );
}

/** The coach's next prompt on the first shift: what to touch (a spot key to light up) and what to do with it. */
function coachStep(def: CounterDef, r: Rules, s: Live): { key: string | null; icon: string; text: string } {
  const waiting = s.customers.filter((c) => c.state === "wait");
  if (!waiting.length) return { key: null, icon: "🧍", text: "Your first customer is coming. Their order shows in a bubble." };
  const want = waiting.flatMap((c) => c.order);
  for (const [st, cs] of Object.entries(s.cells)) {
    const i = cs.findIndex((c) => c.item === "burnt");
    if (i >= 0) { const bin = def.stations.find((x) => x.kind === "bin"); return { key: bin ? `station:${bin.id}` : `cell:${st}:${i}`, icon: "🗑️", text: "Burnt! Drag it into the bin" }; }
  }
  const pi = s.plates.findIndex((p) => p.length && p.some((it) => want.includes(it)));
  if (pi >= 0) {
    const missing = waiting[0].order.filter((o) => !s.plates[pi].includes(o));
    if (!missing.length) return { key: `cust:${waiting[0].id}`, icon: "👉", text: "Now drag the plate onto the customer" };
  }
  for (const [st, cs] of Object.entries(s.cells)) {
    const i = cs.findIndex((c) => c.item && ready(s, c) && want.includes(c.item));
    if (i >= 0) return { key: `cell:${st}:${i}`, icon: "🍽️", text: `${itemOf(def, cs[i].item!).icon} is ready! Drag it onto a plate` };
  }
  for (const [st, cs] of Object.entries(s.cells)) {
    const i = cs.findIndex((c) => c.item && c.item !== "burnt" && !ready(s, c));
    if (i >= 0) return { key: `cell:${st}:${i}`, icon: "⏳", text: "Cooking… wait till the ring turns green" };
  }
  const need = waiting[0].order.find((o) => !(pi >= 0 && s.plates[pi].includes(o))) ?? want[0];
  const cooker = def.stations.find((x) => x.kind === "cook" && x.makes === need);
  if (cooker) return { key: `station:${cooker.id}`, icon: "👆", text: `They want ${itemOf(def, need).icon}: tap the ${cooker.label.toLowerCase()} to cook it` };
  const box = def.stations.find((x) => x.kind === "source" && x.makes === need);
  if (box) return { key: `station:${box.id}`, icon: "👆", text: `Drag ${itemOf(def, need).icon} onto a plate` };
  return { key: null, icon: "💡", text: hint(def, r, s) || "Serve the customer their order" };
}

/** What you're dragging, drawn once when the drag starts. */
function ghostHtml(def: CounterDef, s: Live, from: Spot): string {
  const esc = (t: string) => t.replace(/[<>&]/g, "");
  if (from.k === "plate") return `<span style="display:flex;gap:2px;padding:6px 10px;border-radius:24px;background:#f1f5f9;border:4px solid #fff">${s.plates[from.i].map((it) => `<span>${esc(itemOf(def, it).icon)}</span>`).join("")}</span>`;
  if (from.k === "station") { const st = def.stations.find((x) => x.id === from.st); return `<span>${esc(itemOf(def, st?.makes ?? "").icon)}</span>`; }
  const it = from.k === "cell" ? s.cells[from.st]?.[from.i]?.item : from.k === "plateItem" ? s.plates[from.i]?.[from.j] : null;
  return `<span>${esc(it ? itemOf(def, it).icon : "")}</span>`;
}

function Floater({ text, age }: { text: string; age: number }) {
  return <span className="absolute left-1/2 -translate-x-1/2 top-0 z-20 pointer-events-none whitespace-nowrap text-sm font-black text-amber-300 drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]" style={{ transform: `translate(-50%, ${-age * 24}px)`, opacity: Math.max(0, 1 - age / 1.6) }}>{text}</span>;
}
