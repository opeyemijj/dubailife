"use client";

// The counter kitchen's screen (rules: ./engine.ts), the same for every cooking game. One fixed view, played sideways:
// customers along the top with their order and patience, the counter with plates and the boxes in the middle, the
// cookers along the bottom where your thumbs are. Drag food where it goes (it lifts above your finger so you can see
// it, and snaps to the nearest place it can go; a wrong drop slides back), or tap for the obvious next step.
// It's drawn at 844 × 390 (a phone on its side) and scaled to fit; held upright, it's turned to fit sideways.
// Pause: the button, or leave the app (it pauses itself). The caller saves the shift so it can be continued later.

import { useCallback, useEffect, useRef, useState } from "react";
import { gameAudio } from "@/utils/gameAudio";
import { canPick, drop, hint, itemOf, open, parseSpot, tap, tick, type CounterDef, type Live, type Result, type Rules, type Spot } from "./engine";

export interface Theme { bg: string; wall: string; stripe: string; counter: string; top: string; accent: string; accentText: string }
const W = 844, H = 390;

export function CounterBoard({ def, rules, live, theme, title, target, hints, status, vipOf, paused, onSave, onOver, onLeave, onGiveUp, giveUpLabel = "Give up" }: {
  def: CounterDef; rules: Rules; live: { current: Live }; theme: Theme; title: string; target: number;
  /** Show what to do next (early levels). */
  hints: boolean;
  /** An extra line under the coins (the money so far). */
  status?: (v: Live) => React.ReactNode;
  vipOf?: (id: string) => { name: string; icon: string } | undefined;
  /** Stopped from outside (a sheet over the game). */
  paused: boolean;
  onSave?: () => void; onOver: () => void; onLeave?: () => void; onGiveUp: () => void; giveUpLabel?: string;
}) {
  const [view, setView] = useState<Live>(() => structuredClone(live.current));
  const [held, setHeld] = useState(false);
  const [vp, setVp] = useState({ w: 844, h: 390 });
  const [valid, setValid] = useState<string[]>([]);
  const [hover, setHover] = useState<string | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: Spot; key: string; x: number; y: number; ox: number; oy: number; moved: boolean; id: number } | null>(null);
  const stopped = paused || held || view.over;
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
      }
      if (now - shown > 80) { shown = now; setView(structuredClone(s)); }
      if (now - saved > 3000 && !s.over) { saved = now; calls.current.onSave?.(); }
      if (s.over && !overSent.current) { overSent.current = true; calls.current.onOver(); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [def, rules, live]);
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
  const ring = (key: string) => (hover === key ? "ring-4 ring-white scale-105" : valid.includes(key) ? "ring-2 ring-emerald-300" : "");
  const tip = hints ? hint(def, rules, v) : "";
  const popsAt = (where: string) => v.pops.filter((p) => p.where === where);

  return (
    <div className="fixed inset-0 z-[70] overflow-hidden select-none touch-none" style={{ background: theme.bg }} onPointerDown={down}>
      <div ref={board} className="absolute left-1/2 top-1/2 text-white" style={{ width: W, height: H, transform: `translate(-50%, -50%) rotate(${turned ? 90 : 0}deg) scale(${scale})` }}>
        {/* The wall behind the customers */}
        <div className="absolute inset-x-0 top-0 h-[176px]" style={{ background: `linear-gradient(${theme.wall}, ${theme.wall}ee)` }}>
          <div className="absolute inset-x-0 top-[40px] h-2" style={{ background: theme.stripe }} />
        </div>

        {/* Top bar */}
        <div className="absolute inset-x-0 top-0 h-10 px-2 flex items-center gap-2 bg-black/60">
          <button onPointerDown={(e) => e.stopPropagation()} onClick={() => setHeld(true)} aria-label="Pause" className="w-11 h-9 rounded-xl bg-white/15 text-lg font-black">⏸</button>
          <span className="text-sm font-black whitespace-nowrap">{title}</span>
          <span className="ml-1 rounded-lg bg-black/40 px-2 py-0.5 text-sm font-black tabular-nums">⏱ {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
          <div className="flex-1 relative h-3.5 rounded-full bg-white/15 overflow-hidden mx-1">
            <div className="h-full bg-gradient-to-r from-amber-400 to-orange-500" style={{ width: `${pct * 100}%` }} />
            {[0.5, 0.75, 1].map((m) => <span key={m} className="absolute top-0 h-full w-0.5 bg-white/70" style={{ left: `${m * 100 - 0.5}%` }} />)}
          </div>
          <span className="text-sm font-black tabular-nums whitespace-nowrap">🪙 {v.coins}<span className="text-white/50">/{target}</span></span>
          <span className="text-sm w-14 text-right">{"⭐".repeat(stars) || "☆☆☆"}</span>
        </div>
        {status && <div className="absolute left-2 right-2 top-[44px] text-right pointer-events-none"><span className="inline-block rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-black">{status(v)}</span></div>}

        {/* Customers */}
        <div className="absolute inset-x-0 top-[50px] h-[124px] flex">
          {Array.from({ length: rules.seats }, (_, seat) => {
            const c = v.customers.find((x) => x.seat === seat);
            const key = c ? `cust:${c.id}` : "";
            const vip = c?.vip ? vipOf?.(c.vip) : undefined;
            const frac = c ? Math.max(0, c.patience / c.max) : 0;
            return (
              <div key={seat} className="relative flex-1 flex items-end justify-center gap-1 pb-1">
                {c && (
                  <div data-spot={key} data-drop={c.state === "wait" ? key : undefined} className={`relative flex items-end gap-1.5 rounded-2xl px-1 transition-transform ${ring(key)}`} style={{ animation: "cb-in 300ms ease-out" }}>
                    <Person id={c.id} mood={c.state} />
                    <div className="mb-4 flex flex-col items-start gap-1">
                      {vip && <span className="rounded-full bg-amber-400 text-amber-950 px-1.5 text-[10px] font-black whitespace-nowrap">{vip.icon} {vip.name} · VIP</span>}
                      {c.state === "wait" ? (
                        <>
                          <div className="relative rounded-2xl bg-white shadow-lg px-1.5 py-1 flex gap-0.5">
                            {c.order.map((o, i) => <span key={i} className="w-10 h-10 flex items-center justify-center text-[32px] leading-none">{itemOf(def, o).icon}</span>)}
                            <span className="absolute -left-1.5 bottom-2 w-3 h-3 rotate-45 bg-white" />
                          </div>
                          <span className="w-full h-2 rounded-full bg-black/30 overflow-hidden"><span className={`block h-full ${frac > 0.5 ? "bg-emerald-400" : frac > 0.25 ? "bg-amber-400" : "bg-rose-500 animate-pulse"}`} style={{ width: `${frac * 100}%` }} /></span>
                        </>
                      ) : <span className="text-4xl">{c.state === "happy" ? "😋" : "😠"}</span>}
                    </div>
                  </div>
                )}
                {popsAt(`seat:${seat}`).map((p) => <Floater key={p.id} text={p.text} age={v.t - p.at} />)}
              </div>
            );
          })}
        </div>

        {/* The counter: plates, boxes, the bin */}
        <div className="absolute inset-x-0 top-[176px] h-[94px] px-2 flex items-center gap-2" style={{ background: theme.counter }}>
          <div className="absolute inset-x-0 top-0 h-2" style={{ background: theme.top }} />
          {v.plates.map((p, i) => {
            const key = `plate:${i}`;
            return (
              <div key={i} data-spot={key} data-drop={key} className={`relative mt-1 w-[150px] h-[78px] rounded-[26px] bg-slate-100 border-4 border-white shadow-inner flex items-center justify-center gap-0.5 px-1 transition-transform ${ring(key)}`}>
                {p.length === 0 && <span className="text-[11px] font-black text-slate-400">Plate {i + 1}</span>}
                {p.map((it, j) => <span key={j} className="w-[34px] h-[52px] flex items-center justify-center text-[32px] leading-none">{itemOf(def, it).icon}</span>)}
              </div>
            );
          })}
          <div className="flex-1" />
          {boxes.map((st) => {
            const key = `station:${st.id}`;
            return (
              <div key={st.id} data-spot={key} data-drop={st.kind === "source" ? undefined : key}
                className={`relative mt-1 w-[76px] h-[80px] rounded-2xl flex flex-col items-center justify-center shadow-lg transition-transform ${st.kind === "bin" ? "bg-slate-700" : "bg-white/90 text-slate-900"} ${ring(key)}`}>
                <span className="text-[34px] leading-none">{st.kind === "source" ? itemOf(def, st.makes!).icon : st.icon}</span>
                <span className="mt-1 text-[10px] font-black leading-tight text-center px-1">{st.label}</span>
                {popsAt(key).map((p) => <Floater key={p.id} text={p.text} age={v.t - p.at} />)}
              </div>
            );
          })}
        </div>

        {/* The cookers */}
        <div className="absolute inset-x-0 bottom-0 h-[120px] px-2 flex items-center justify-center gap-3.5 bg-gradient-to-b from-slate-600 to-slate-800">
          {cookers.map((st) => (
            <div key={st.id} className="flex items-center gap-1 rounded-2xl bg-black/30 p-1">
              <div data-spot={`station:${st.id}`} className="flex flex-col items-center justify-center rounded-xl bg-amber-100 text-slate-900 shadow" style={{ width: slot * 0.85, height: slot + 18 }}>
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
                  <div key={i} data-spot={key} data-drop={key} className={`relative rounded-full flex items-center justify-center transition-transform ${ring(key)} ${burn > 0.5 ? "animate-pulse" : ""}`}
                    style={{ width: slot, height: slot, background: `conic-gradient(${color} ${sweep * 360}deg, rgba(255,255,255,0.12) 0)` }}>
                    <div className="absolute inset-[5px] rounded-full bg-zinc-900 shadow-inner flex items-center justify-center" style={{ boxShadow: isReady && burn < 0.5 ? "0 0 14px 3px #fde047" : undefined }}>
                      {c.item && <span className={`leading-none ${prog < 1 ? "opacity-60 grayscale-[40%]" : ""}`} style={{ fontSize: slot * 0.5 }}>{itemOf(def, c.item).icon}</span>}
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

        {tip && !stopped && <p className="absolute left-2 top-[44px] max-w-[460px] pointer-events-none"><span className="inline-block rounded-full bg-black/75 px-3 py-1 text-xs font-bold">{tip}</span></p>}
        {v.combo > 1 && v.t - v.lastServe < 1.5 && <p className="absolute inset-x-0 top-[110px] text-center text-3xl font-black text-amber-300 drop-shadow pointer-events-none animate-bounce">Combo ×{v.combo}!</p>}

        {held && !paused && (
          <div className="absolute inset-0 z-10 bg-black/70 flex items-center justify-center" onPointerDown={(e) => e.stopPropagation()}>
            <div className="w-[340px] rounded-3xl bg-slate-900 border border-white/10 p-5 space-y-3 text-center">
              <p className="text-3xl">⏸</p>
              <p className="text-xl font-black">Paused</p>
              <p className="text-xs text-white/60">The clock, the customers and the cookers have stopped. Leave and your shift is kept for 24 hours.</p>
              <button onClick={() => setHeld(false)} className="w-full h-12 rounded-2xl text-base font-black" style={{ background: theme.accent, color: theme.accentText }}>▶ Resume</button>
              {onLeave && <button onClick={() => { onSave?.(); onLeave(); }} className="w-full h-11 rounded-2xl bg-white/10 text-sm font-black">Leave · continue later</button>}
              <button onClick={() => { setHeld(false); onGiveUp(); }} className="w-full h-9 rounded-2xl text-xs font-black text-rose-300">{giveUpLabel}</button>
            </div>
          </div>
        )}
      </div>
      <div ref={ghost} className="fixed left-0 top-0 z-[90] pointer-events-none items-center justify-center gap-0.5 drop-shadow-2xl" style={{ display: "none", fontSize: 40, lineHeight: 1 }} />
      <style>{"@keyframes cb-in{from{transform:translateX(60px);opacity:0}to{transform:none;opacity:1}}"}</style>
    </div>
  );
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

// ---------------------------------------------------------------- the customers: drawn, not modelled

const SKIN = ["#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#ffdbac", "#a0662f"];
const TOPS = ["#2563eb", "#16a34a", "#db2777", "#f59e0b", "#7c3aed", "#0891b2", "#e11d48", "#334155"];
function Person({ id, mood }: { id: number; mood: "wait" | "happy" | "angry" }) {
  const kind = (id * 7) % 5, skin = SKIN[(id * 5) % SKIN.length], top = TOPS[(id * 3) % TOPS.length];
  const robe = kind === 0 ? "#f8fafc" : kind === 1 ? "#111827" : top;
  return (
    <div className="relative w-[60px] h-[96px] shrink-0">
      {/* Body */}
      <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[54px] h-[46px] rounded-t-[26px]" style={{ background: robe }} />
      {kind === 4 && <div className="absolute bottom-[18px] left-1/2 -translate-x-1/2 w-[20px] h-[22px] rounded bg-white/25" />}
      {/* Head and what's on it */}
      {(kind === 0 || kind === 1) && <div className="absolute bottom-[34px] left-1/2 -translate-x-1/2 w-[46px] h-[52px] rounded-t-[24px] rounded-b-[10px]" style={{ background: kind === 0 ? "#ffffff" : "#1f2937" }} />}
      <div className="absolute bottom-[42px] left-1/2 -translate-x-1/2 w-[36px] h-[38px] rounded-full" style={{ background: skin }}>
        <span className="absolute top-[14px] left-[9px] w-1.5 h-1.5 rounded-full bg-slate-900" />
        <span className="absolute top-[14px] right-[9px] w-1.5 h-1.5 rounded-full bg-slate-900" />
        <span className={`absolute left-1/2 -translate-x-1/2 bottom-[7px] w-3 ${mood === "angry" ? "h-1 rounded-t-full border-t-2" : "h-1.5 rounded-b-full border-b-2"} border-slate-900`} />
      </div>
      {kind === 0 && <div className="absolute bottom-[74px] left-1/2 -translate-x-1/2 w-[40px] h-[8px] rounded-full bg-slate-900" />}
      {kind === 2 && <div className="absolute bottom-[68px] left-1/2 -translate-x-1/2 w-[38px] h-[16px] rounded-t-full bg-stone-800" />}
      {kind === 3 && <div className="absolute bottom-[44px] left-1/2 -translate-x-1/2 w-[44px] h-[40px] rounded-t-full -z-0" style={{ background: "#7c2d12", clipPath: "polygon(0 0,100% 0,100% 100%,82% 100%,82% 40%,18% 40%,18% 100%,0 100%)" }} />}
      {kind === 4 && <div className="absolute bottom-[70px] left-1/2 -translate-x-[40%] w-[44px] h-[14px] rounded-t-full" style={{ background: top }} />}
    </div>
  );
}
