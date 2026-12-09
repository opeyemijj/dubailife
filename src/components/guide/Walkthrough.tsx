"use client";

// Walkthroughs (src/data/guide/tours.json): the first time you open your home, the map of Dubai, Abu Dhabi or Doha, a
// glowing ring and a pointing hand jump from thing to thing (the camera flies from building to building on the map;
// the Dubai one ends by opening your phone and going through its apps) and a bubble beside each says what you can do
// there. Not a popup: it points at the real thing. It runs until the end or until you tap Skip, waits its turn behind
// other popups (lib/popups), and is kept as seen on this device. Me → Help can start any of them again (startTour).

/* eslint-disable react-hooks/set-state-in-effect */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import TOURS from "@/data/guide/tours.json";
import { useCitizen } from "@/lib/citizenStore";
import { POPUP, askedFor, usePopupTurn } from "@/lib/popups";
import { gameAudio } from "@/utils/gameAudio";
import { markTipsSeen } from "@/components/guide/Tips";

interface Step { icon: string; title: string; text: string; map?: string; el?: string; phone?: "open" | "close" }
export interface Tour { id: string; where: string[]; name: string; steps: Step[] }
export const TOUR_LIST = TOURS.tours as Tour[];
const tourAt = (path: string) => TOUR_LIST.find((t) => t.where.includes(path.replace(/\/$/, "") || "/")) ?? null;

// ---------------------------------------------------------------- seen (this device) and running

const listeners = new Set<() => void>();
const sub = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const emit = () => listeners.forEach((l) => l());
const seenKey = (id: string, who: string) => `dl-tour:${id}:${who}`;
const isSeen = (id: string, who: string) => { try { return localStorage.getItem(seenKey(id, who)) === "1"; } catch { return true; } };
const setSeen = (id: string, who: string, seen: boolean) => {
  try { if (seen) localStorage.setItem(seenKey(id, who), "1"); else localStorage.removeItem(seenKey(id, who)); } catch { /* storage blocked */ }
  emit();
};
let running: string | null = null;
const setRunning = (id: string | null) => { running = id; emit(); };

/** Is a walkthrough showing right now (tips and the like keep out of its way). */
export function useTourRunning(): boolean {
  return useSyncExternalStore(sub, () => running !== null, () => false);
}
/** Is this tour still to come for you (the home's move-in guide waits for it). */
export function useTourPending(id: string): boolean {
  const { citizen } = useCitizen();
  const who = citizen?.id ?? "";
  return useSyncExternalStore(sub, () => !!who && !isSeen(id, who), () => false);
}
/** Take a tour again: from anywhere, it goes to the tour's page and starts. */
export function startTour(id: string) {
  window.dispatchEvent(new CustomEvent("dubai:tour", { detail: id }));
}

// ---------------------------------------------------------------- the host

export function TourHost() {
  const path = usePathname() ?? "";
  const router = useRouter();
  const { citizen } = useCitizen();
  const who = citizen?.id ?? "";
  const tour = tourAt(path);
  const seen = useSyncExternalStore(sub, () => (tour && who ? isSeen(tour.id, who) : true), () => true);
  // A beat after the page opens, so the map has drawn and whatever is due on arrival is in line first.
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (!tour || seen || !who) return;
    const t = setTimeout(() => setSettled(tour.id), tour.where[0] === "/home" ? 1500 : 2500);
    return () => clearTimeout(t);
  }, [tour, seen, who]);
  // Me → Help: take a tour again.
  useEffect(() => {
    const again = (e: Event) => {
      const t = TOUR_LIST.find((x) => x.id === (e as CustomEvent<string>).detail);
      if (!t || !who) return;
      askedFor(`tour:${t.id}`);
      setSeen(t.id, who, false);
      if (!t.where.includes(path)) router.push(t.where[0]);
    };
    window.addEventListener("dubai:tour", again);
    return () => window.removeEventListener("dubai:tour", again);
  }, [who, path, router]);

  const want = !!tour && !seen && !!who && settled === tour.id && !path.startsWith("/dev");
  const turn = usePopupTurn(`tour:${tour?.id ?? ""}`, want, POPUP.daily);
  if (!want || !turn || !tour) return null;
  return <Walkthrough key={tour.id} tour={tour} onDone={() => {
    setSeen(tour.id, who, true);
    // The map's slides and the page's tip would only say it again.
    markTipsSeen(tour.id === "dubai" ? [...tour.where, "phone:home"] : tour.where);
    try { if (tour.id === "dubai") sessionStorage.setItem("map-actions-seen", "1"); } catch { /* storage blocked */ }
  }} />;
}

// ---------------------------------------------------------------- the walkthrough

type Box = { x: number; y: number; w: number; h: number; round: boolean };
const PAD = 8;

/** Where an element is on screen (scrolled into view first), or null if it isn't showing. */
async function findEl(selector: string): Promise<Box | null> {
  const visible = () => [...document.querySelectorAll<HTMLElement>(selector)].find((e) => e.getClientRects().length > 0 && e.offsetWidth > 0) ?? null;
  let el = visible();
  for (let i = 0; !el && i < 10; i++) { await wait(150); el = visible(); }
  if (!el) return null;
  const r0 = el.getBoundingClientRect();
  if (r0.top < 60 || r0.bottom > window.innerHeight - 60) { el.scrollIntoView({ block: "center", behavior: "instant" }); await wait(60); }
  // Wait for any scrolling to stop: measured mid-scroll, the ring lands in the wrong place.
  let r = el.getBoundingClientRect();
  for (let k = 0, still = 0; k < 25 && still < 3; k++) {
    await wait(80);
    const n = el.getBoundingClientRect();
    still = Math.abs(n.top - r.top) < 0.5 && Math.abs(n.left - r.left) < 0.5 ? still + 1 : 0;
    r = n;
  }
  const round = Math.abs(r.width - r.height) < 6;
  return { x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2, round };
}
const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

/** Fly the map to a building; where it is on screen once there. */
function focusMap(id: string): Promise<Box | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (pt: { x: number; y: number } | null) => {
      if (done) return;
      done = true;
      resolve(pt ? { x: pt.x - 70, y: pt.y - 70, w: 140, h: 140, round: true } : null);
    };
    setTimeout(() => finish(null), 4500);
    window.dispatchEvent(new CustomEvent("dubai:map-focus", { detail: { id, reply: finish } }));
  });
}

export function Walkthrough({ tour, onDone }: { tour: Tour; onDone: () => void }) {
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [moving, setMoving] = useState(true);
  const [size, setSize] = useState(() => ({ w: typeof window === "undefined" ? 400 : window.innerWidth, h: typeof window === "undefined" ? 800 : window.innerHeight }));
  const dir = useRef(1);
  const phoneOpened = useRef(false);
  const step = tour.steps[i];

  useEffect(() => { setRunning(tour.id); return () => setRunning(null); }, [tour.id]);
  useEffect(() => {
    const r = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", r);
    return () => window.removeEventListener("resize", r);
  }, []);

  const finish = useCallback(() => {
    if (phoneOpened.current) window.dispatchEvent(new Event("dubai:close-phone"));
    onDone();
  }, [onDone]);

  // Each step: open or close the phone, fly to the building or find the button, then point at it.
  useEffect(() => {
    let live = true;
    setMoving(true);
    void (async () => {
      if (step.phone === "open") { phoneOpened.current = true; window.dispatchEvent(new CustomEvent("dubai:open-phone")); await wait(450); }
      if (step.phone === "close") { phoneOpened.current = false; window.dispatchEvent(new Event("dubai:close-phone")); await wait(250); }
      const b = step.map ? await focusMap(step.map) : step.el ? await findEl(step.el) : null;
      if (!live) return;
      // A button that isn't on screen just now (a cleared screen, another city): on to the next step.
      if (step.el && !b) {
        const next = i + dir.current;
        if (next >= 0 && next < tour.steps.length) setI(next); else finish();
        return;
      }
      setBox(b);
      setMoving(false);
      gameAudio.sfx("open");
    })();
    return () => { live = false; };
  }, [i, step, tour.steps.length, finish]);

  const go = (d: number) => {
    gameAudio.playClickSound();
    dir.current = d;
    const next = i + d;
    if (next >= tour.steps.length) { finish(); return; }
    if (next >= 0) setI(next);
  };

  // The bubble: under the thing it points at (or over it, low on the screen), or in the middle with nothing to point at.
  const W = Math.min(size.w - 24, 340);
  const cx = box ? box.x + box.w / 2 : size.w / 2;
  const below = !box || box.y + box.h / 2 < size.h * 0.55;
  const left = Math.max(12, Math.min(size.w - W - 12, cx - W / 2));
  const bubbleStyle: React.CSSProperties = box
    ? (below ? { top: Math.min(box.y + box.h + 44, size.h - 230), left, width: W } : { bottom: Math.max(12, size.h - box.y + 44), left, width: W })
    : { top: "50%", left, width: W, transform: "translateY(-50%)" };
  const last = i === tour.steps.length - 1;
  const spot = box ?? { x: size.w / 2, y: size.h / 2, w: 0, h: 0, round: true };

  return createPortal(
    <div className="fixed inset-0 z-[210] select-none" aria-live="polite">
      {/* Tapping anywhere goes on (the city stays put behind it until the tour's done). */}
      <div className="absolute inset-0" onClick={() => !moving && go(1)} />
      {/* The spotlight: everything else dimmed; it glides from one thing to the next. */}
      <div className={`absolute pointer-events-none border-[3px] border-amber-300 transition-all duration-700 ease-in-out ${spot.round ? "rounded-full" : "rounded-2xl"} ${box ? "" : "opacity-0"}`}
        style={{ left: spot.x, top: spot.y, width: spot.w, height: spot.h, boxShadow: "0 0 0 9999px rgba(2,6,23,0.55), 0 0 24px 6px rgba(252,211,77,0.65)" }}>
        {box && !moving && <span className={`absolute inset-0 border-4 border-amber-300 animate-ping ${spot.round ? "rounded-full" : "rounded-2xl"}`} />}
      </div>
      {!box && <div className="absolute inset-0 bg-slate-950/55 pointer-events-none transition-opacity duration-500" />}
      {/* The hand, pointing at it. */}
      {box && (
        <div className={`absolute pointer-events-none text-4xl transition-all duration-700 ease-in-out ${moving ? "opacity-0" : "opacity-100"}`}
          style={below ? { left: cx - 14, top: box.y + box.h - 6 } : { left: cx - 14, top: box.y - 44 }}>
          <span className={`block animate-bounce drop-shadow-lg ${below ? "" : "rotate-180"}`}>👆</span>
        </div>
      )}
      {/* The bubble. */}
      <div key={i} className="absolute rounded-3xl bg-white text-slate-900 shadow-2xl p-4 animate-[sheetUp_0.3s_ease-out] transition-all duration-500" style={bubbleStyle} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="text-3xl leading-none">{step.icon}</span>
          <div className="flex-1 min-w-0">
            <p className="font-black text-lg leading-tight">{step.title}</p>
            <p className="mt-1 text-[15px] leading-snug text-slate-600">{step.text}</p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2">
          {!last && <button onClick={() => { gameAudio.playClickSound(); finish(); }} className="h-9 px-3 rounded-full text-sm font-bold text-slate-500 active:scale-95">Skip tour</button>}
          <span className="flex-1 text-center text-xs font-bold text-slate-400 tabular-nums">{i + 1} / {tour.steps.length}</span>
          {i > 0 && <button onClick={() => go(-1)} disabled={moving} className="h-10 w-10 rounded-full bg-slate-100 font-black active:scale-95 disabled:opacity-40" aria-label="Back">‹</button>}
          <button onClick={() => go(1)} disabled={moving} className="h-10 px-5 rounded-full bg-emerald-600 text-white font-black active:scale-95 disabled:opacity-60">
            {last ? "Let's go!" : moving ? "…" : "Next ›"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
