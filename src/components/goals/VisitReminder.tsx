"use client";

// A tourist's visit near its end (lib/visit; owner, 2026-12-09: "at day 30 extend the visa or become a resident"):
// once a day, from 5 days before it ends (and every day once it's over), a card to extend it or become a resident.
// It waits its turn like every popup (lib/popups); "Later" puts it off until tomorrow.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useCitizen } from "@/lib/citizenStore";
import { extendVisit, FINE_PER_DAY, useVisit, VISIT } from "@/lib/visit";
import { openGoalSetup } from "@/components/goals/GoalSetup";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { ModalPortal } from "@/components/ui/modal-portal";
import { gameAudio } from "@/utils/gameAudio";

const KEY = "dl_visit_reminded";
const today = () => new Date().toISOString().slice(0, 10);
const remindedToday = () => { try { return localStorage.getItem(KEY) === today(); } catch { return false; } };

export function VisitReminder() {
  const { citizen } = useCitizen();
  const router = useRouter();
  const { visit } = useVisit(citizen?.id);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const want = !!citizen?.id && !!visit?.canExtend && !hidden && !remindedToday();
  const turn = usePopupTurn("visit-end", want, POPUP.daily);
  if (!turn || !visit) return null;

  const later = () => { try { localStorage.setItem(KEY, today()); } catch { /* storage blocked */ } setHidden(true); };
  const extend = async () => {
    setBusy(true); setError(null);
    const r = await extendVisit();
    setBusy(false);
    if (r.error) { setError(r.error); return; }
    gameAudio.playCoinSound();
    later();
  };
  const over = visit.daysLeft <= 0;
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Your visit is ending">
        <div className="w-full sm:max-w-sm rounded-[2rem] bg-white text-slate-900 p-6 text-center space-y-3 shadow-2xl">
          <p className="text-5xl">🛬</p>
          <h2 className="text-2xl font-black leading-tight">
            {!over ? `Your visit ends in ${visit.daysLeft} day${visit.daysLeft === 1 ? "" : "s"}`
              : visit.daysLeft === 0 ? "Your visit ended today" : `Your visit ended ${-visit.daysLeft} day${visit.daysLeft === -1 ? "" : "s"} ago`}
          </h2>
          <p className="text-sm text-slate-600">
            {over
              ? `Extend it now: AED ${visit.fee.toLocaleString()}, the fee plus AED ${FINE_PER_DAY} for each day over. Or move here for good as a resident.`
              : `Staying longer? Extend it by ${VISIT.days} days for AED ${visit.fee.toLocaleString()}, or move here as a resident: a home, and a job if you want one.`}
          </p>
          <button onClick={() => void extend()} disabled={busy} className="w-full h-12 rounded-2xl bg-amber-400 text-slate-950 font-black disabled:opacity-60">
            {busy ? "Extending…" : `Extend ${VISIT.days} days · AED ${visit.fee.toLocaleString()}`}
          </button>
          <button onClick={() => { later(); openGoalSetup("resident"); }} className="w-full h-11 rounded-2xl bg-teal-600 text-white font-black">🏙️ Become a resident</button>
          <div className="flex gap-2">
            <button onClick={() => { later(); router.push("/wallet"); }} className="flex-1 h-10 rounded-2xl bg-slate-100 text-sm font-bold text-slate-700">Add money</button>
            <button onClick={later} className="flex-1 h-10 rounded-2xl bg-slate-100 text-sm font-bold text-slate-700">Later</button>
          </div>
          {error && <p className="text-xs font-bold text-rose-600" role="alert">{error}</p>}
        </div>
      </div>
    </ModalPortal>
  );
}
