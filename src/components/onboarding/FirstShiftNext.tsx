"use client";

// After a new player's first shift (from /first-job, ?first=1): the call to go and explore Dubai (owner,
// 2026-12-09), with home (decorating, the home tour, the daily reward) as the other way. The map's first visit then
// asks for the app and notifications (ExploreAppSetup, owner 2026-12-10).

import { useRouter } from "next/navigation";
import { ModalPortal } from "@/components/ui/modal-portal";
import { gameAudio } from "@/utils/gameAudio";

export function FirstShiftNext() {
  const router = useRouter();
  const go = (to: string) => { gameAudio.playConfirmSound(); router.push(to); };
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[400] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Your first shift is done">
        <div className="w-full sm:max-w-sm rounded-[2rem] bg-white text-slate-900 p-6 text-center space-y-3 shadow-2xl animate-in slide-in-from-bottom-8 duration-300">
          <p className="text-5xl">🎉</p>
          <h2 className="text-2xl font-black leading-tight">First shift done!</h2>
          <p className="text-sm text-slate-600">You&apos;ve earned your first money in Dubai. Now go and see the city: malls, beaches, clubs and real players.</p>
          <button onClick={() => go("/explore")} className="w-full h-14 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-lg font-black shadow-lg shadow-emerald-500/25">🗺️ Explore Dubai</button>
          <button onClick={() => go("/home")} className="w-full h-11 rounded-2xl bg-slate-100 font-bold text-slate-700">🏠 Go home</button>
        </div>
      </div>
    </ModalPortal>
  );
}
