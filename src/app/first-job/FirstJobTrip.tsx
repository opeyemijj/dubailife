"use client";

// Getting to your first job (owner, 2026-12-09): you start on the side of the road, choose a taxi or the metro, ride
// there (the same 3D rides as anywhere in the city, components/transit), step out in front of the shop, the boss
// greets you, you walk in, and the shift starts. Your new employer pays this first trip, so a guest with no wallet
// can take it too. The trip is part of the first day (owner, 2026-12-10): taxi, metro or walk, no skipping.

import { useEffect, useMemo, useRef, useState } from "react";
import { footstep } from "@/components/transit/transitAudio";
import { ArrowLeft } from "lucide-react";
import { TaxiJourney } from "@/components/transit/TaxiJourney";
import { MetroJourney } from "@/components/transit/MetroJourney";
import { ModalPortal } from "@/components/ui/modal-portal";
import { distanceMetres, HOME_SPOT } from "@/lib/city/geo";
import { metroPlan } from "@/lib/transit";
import type { AvatarLookProps } from "@/components/avatar/roster";
import type { FIRST_JOBS } from "@/lib/firstDay";
import { gameAudio } from "@/utils/gameAudio";
import { firstJobSpot } from "./firstJobSpot";

type Job = (typeof FIRST_JOBS)[number];
type Stage = "choose" | "taxi" | "metro" | "walk" | "outside" | "entering";
/** The walk plays in a few seconds; the minutes shown are a real walking pace (about 80 m a minute). */
const WALK_MS = 9000;

/** Where you stand at the end of the trip, for moving the player there on the map. */
export { firstJobSpot };

export function FirstJobTrip({ job, look, onArrived, onCancel }: {
  job: Job; look?: AvatarLookProps;
  /** In the shop: start the shift. `skipped` when they skipped the trip. */
  onArrived: (skipped: boolean) => void;
  onCancel: () => void;
}) {
  const [stage, setStage] = useState<Stage>("choose");
  const to = firstJobSpot(job);
  const metres = Math.max(1500, distanceMetres(HOME_SPOT, to));
  const metro = useMemo(() => metroPlan(HOME_SPOT, to), [to]);
  const taxiMinutes = Math.max(5, Math.round(metres / 1000 * 2 + 3));

  const walkMinutes = Math.max(5, Math.round(metres / 80));
  const choose = (s: "taxi" | "metro" | "walk") => { gameAudio.playClickSound(); setStage(s); };
  const walkIn = () => {
    gameAudio.playConfirmSound();
    setStage("entering");
    setTimeout(() => onArrived(false), 700);
  };

  if (stage === "walk") return <WalkThere job={job} minutes={walkMinutes} onArrive={() => setStage("outside")} onCancel={() => setStage("choose")} />;
  if (stage === "taxi") {
    return <TaxiJourney metres={metres} destination={job.name} look={look} paidBy={job.name} waitForWave
      onPay={() => true} onArrive={() => setStage("outside")} onCancel={() => setStage("choose")} />;
  }
  if (stage === "metro" && metro) {
    return <MetroJourney fromMap={metro.from.map!} toMap={metro.to.map!} gold={false} look={look} paidBy={job.name}
      onPay={() => true} onArrive={() => setStage("outside")} onCancel={() => setStage("choose")} />;
  }

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] overflow-y-auto bg-gradient-to-b from-slate-900 via-indigo-950 to-amber-900 text-white flex flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {stage === "choose" ? (
          <div className="max-w-md w-full mx-auto flex-1 flex flex-col">
            <header className="flex items-center gap-3">
              <button onClick={onCancel} className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the jobs"><ArrowLeft className="w-4 h-4" /></button>
              <div>
                <p className="text-[11px] font-black uppercase tracking-widest text-amber-300">Your first day</p>
                <h1 className="text-xl font-black leading-tight">Get to {job.name}</h1>
              </div>
            </header>
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-4">
              <p className="text-6xl" aria-hidden>🧍</p>
              <p className="text-lg font-black">You&apos;re on the side of the road outside The Dubai Mall.</p>
              <p className="text-sm text-white/75">{job.boss.name}, {job.boss.role} at {job.name}, is expecting you. How will you get there?</p>
            </div>
            <div className="space-y-3">
              <button onClick={() => choose("taxi")} className="w-full flex items-center gap-4 rounded-3xl bg-amber-400 text-slate-950 p-4 text-left shadow-xl active:scale-[0.99] transition-transform">
                <span className="text-4xl shrink-0">🚕</span>
                <span className="flex-1 min-w-0">
                  <span className="block font-black text-lg leading-tight">Take a taxi</span>
                  <span className="block text-xs font-semibold text-slate-800">Wave one down, door to door in about {taxiMinutes} min</span>
                </span>
              </button>
              {metro && (
                <button onClick={() => choose("metro")} className="w-full flex items-center gap-4 rounded-3xl bg-red-600 text-white p-4 text-left shadow-xl active:scale-[0.99] transition-transform">
                  <span className="text-4xl shrink-0">🚇</span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-black text-lg leading-tight">Take the metro</span>
                    <span className="block text-xs font-semibold text-white/85">From {metro.from.en}, {metro.stops} stop{metro.stops === 1 ? "" : "s"} on the Red Line</span>
                  </span>
                </button>
              )}
              <button onClick={() => choose("walk")} className="w-full flex items-center gap-4 rounded-3xl bg-white/10 border border-white/20 text-white p-4 text-left shadow-xl active:scale-[0.99] transition-transform">
                <span className="text-4xl shrink-0">🚶</span>
                <span className="flex-1 min-w-0">
                  <span className="block font-black text-lg leading-tight">Walk there</span>
                  <span className="block text-xs font-semibold text-white/75">Free, about {walkMinutes} min on foot through the city</span>
                </span>
              </button>
              <p className="text-center text-xs text-white/70">🎁 {job.name} pays for your taxi or metro.</p>
            </div>
          </div>
        ) : (
          <div className="max-w-md w-full mx-auto flex-1 flex flex-col justify-center gap-5">
            <div className={`rounded-[2rem] bg-white text-slate-900 shadow-2xl overflow-hidden transition-all duration-700 ${stage === "entering" ? "scale-110 opacity-0" : ""}`}>
              <div className="bg-gradient-to-b from-red-700 to-red-800 text-white text-center py-4">
                <p className="text-3xl">{job.icon}</p>
                <p className="text-2xl font-black tracking-wide uppercase">{job.name}</p>
                <p className="text-[11px] font-bold text-white/75">Now hiring · Staff entrance</p>
              </div>
              <div className="p-5 space-y-4">
                <p className="text-sm text-slate-500 text-center">You&apos;ve arrived. {job.boss.name} is waiting at the door.</p>
                <div className="flex gap-3 items-start">
                  <span className="w-11 h-11 rounded-full bg-amber-100 flex items-center justify-center text-2xl shrink-0" aria-hidden>🧑‍🍳</span>
                  <div className="rounded-2xl rounded-tl-sm bg-slate-100 px-3.5 py-2.5">
                    <p className="text-[11px] font-black text-slate-500">{job.boss.name}, {job.boss.role}</p>
                    <p className="text-sm font-semibold">&ldquo;{job.boss.line}&rdquo;</p>
                  </div>
                </div>
                <button onClick={walkIn} disabled={stage === "entering"} className="w-full h-14 rounded-2xl bg-emerald-600 text-white font-black text-lg shadow-lg active:scale-95">🚪 Walk in and start</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </ModalPortal>
  );
}

/** On foot to the shop: along the pavement past the city, a step at a time, then you're outside. */
function WalkThere({ job, minutes, onArrive, onCancel }: { job: Job; minutes: number; onArrive: () => void; onCancel: () => void }) {
  const [t, setT] = useState(0);
  const arrive = useRef(onArrive);
  useEffect(() => { arrive.current = onArrive; }, [onArrive]);
  useEffect(() => {
    const start = performance.now();
    let raf = 0, lastStep = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / WALK_MS);
      setT(p);
      if (now - lastStep > 420) { lastStep = now; try { footstep("pavement", 0.5); } catch { /* no audio */ } }
      if (p < 1) raf = requestAnimationFrame(tick);
      else setTimeout(() => arrive.current(), 400);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  const sights = ["🏙️", "🌴", "🕌", "🌴", "🏬", "🌴", job.icon];
  const left = Math.max(0, Math.ceil(minutes * (1 - t)));
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] bg-gradient-to-b from-sky-400 via-sky-200 to-amber-100 text-slate-900 flex flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]" role="dialog" aria-modal="true" aria-label={`Walking to ${job.name}`}>
        <header className="max-w-md w-full mx-auto flex items-center gap-3">
          <button onClick={onCancel} className="w-10 h-10 rounded-full bg-white/70 flex items-center justify-center" aria-label="Back"><ArrowLeft className="w-4 h-4" /></button>
          <div>
            <p className="text-[11px] font-black uppercase tracking-widest text-sky-800">On foot</p>
            <h1 className="text-xl font-black leading-tight">Walking to {job.name}</h1>
          </div>
        </header>
        <div className="flex-1 max-w-md w-full mx-auto flex flex-col justify-end pb-10">
          <div className="relative h-40 overflow-hidden">
            <div className="absolute inset-x-0 bottom-6 flex justify-between text-5xl" style={{ transform: `translateX(${-t * 40}%)`, width: "170%" }} aria-hidden>
              {sights.map((x, i) => <span key={i}>{x}</span>)}
            </div>
            <span className="absolute bottom-3 text-5xl transition-none" style={{ left: `${8 + t * 70}%`, transform: `translateY(${Math.sin(t * 60) * 3}px) scaleX(-1)` }} aria-hidden>🚶</span>
            <div className="absolute inset-x-0 bottom-0 h-3 rounded-full bg-slate-400/60" />
          </div>
          <div className="mt-5 rounded-3xl bg-white/80 p-4 text-center space-y-2 shadow">
            <p className="font-black">{t < 1 ? `${left} min to ${job.name}` : `You're at ${job.name}!`}</p>
            <div className="h-2 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${t * 100}%` }} /></div>
            <p className="text-xs text-slate-500">Sun, palm trees and the city on the way. {job.boss.name} is expecting you.</p>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
