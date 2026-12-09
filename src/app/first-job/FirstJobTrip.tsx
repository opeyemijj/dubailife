"use client";

// Getting to your first job (owner, 2026-12-09): you start on the side of the road, choose a taxi or the metro, ride
// there (the same 3D rides as anywhere in the city, components/transit), step out in front of the shop, the boss
// greets you, you walk in, and the shift starts. Your new employer pays this first trip, so a guest with no wallet
// can take it too. Skip the trip is always there for anyone who just wants to play.

import { useMemo, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { TaxiJourney } from "@/components/transit/TaxiJourney";
import { MetroJourney } from "@/components/transit/MetroJourney";
import { ModalPortal } from "@/components/ui/modal-portal";
import { distanceMetres, entranceOf, HOME_SPOT } from "@/lib/city/geo";
import { metroPlan } from "@/lib/transit";
import type { AvatarLookProps } from "@/components/avatar/roster";
import type { FIRST_JOBS } from "@/lib/firstDay";
import { gameAudio } from "@/utils/gameAudio";

type Job = (typeof FIRST_JOBS)[number];
type Stage = "choose" | "taxi" | "metro" | "outside" | "entering";

/** Where you stand at the end of the trip, for moving the player there on the map. */
export const firstJobSpot = (job: Job) => entranceOf(job.place) ?? HOME_SPOT;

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

  const choose = (s: "taxi" | "metro") => { gameAudio.playClickSound(); setStage(s); };
  const walkIn = () => {
    gameAudio.playConfirmSound();
    setStage("entering");
    setTimeout(() => onArrived(false), 700);
  };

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
              <p className="text-center text-xs text-white/70">🎁 {job.name} pays for your first trip.</p>
              <button onClick={() => onArrived(true)} className="block mx-auto text-xs font-bold text-white/50 underline">Skip the trip</button>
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
