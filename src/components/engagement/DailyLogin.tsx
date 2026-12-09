"use client";

// The 7-day login calendar (M-1): once a game day (from 09:00 Dubai time) a sheet shows the week's rewards and today's to
// collect: game AED, season XP, a frame on day 7, and milestone rewards at 30, 60 and 100 days. One missed day a
// month is covered by a streak saver. The server decides the reward (claim_daily_login).

import { useEffect, useState } from "react";
import Link from "next/link";
import { ShoppingBag, X } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { useCurrentCity } from "@/lib/city/presence";
import { useCitizen } from "@/lib/citizenStore";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { ModalPortal } from "@/components/ui/modal-portal";
import { claimDailyLogin, itemById, loadDailyLogin, type DailyLogin, type LoginReward } from "@/lib/gems";
import { gameAudio } from "@/utils/gameAudio";
import EARN from "@/data/life/earnings.json";

const SKIPPED = "daily-login-skipped";

export function DailyLoginHost() {
  const { city } = useCurrentCity();
  const { citizen } = useCitizen();
  // Kept with the account it was loaded for: after logging out (or switching accounts) it no longer shows (it used
  // to pop up over the logged-out landing page).
  const [loaded, setSt] = useState<{ id: string; d: DailyLogin } | null>(null);
  const [got, setGot] = useState<{ day: number; gems: number; aed: number; items: string[]; xp: number; milestone: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [closed, setClosed] = useState(false);
  const id = citizen?.id;

  useEffect(() => {
    if (!id) return;
    let live = true;
    const t = setTimeout(() => void loadDailyLogin().then((d) => { if (live && d) setSt({ id, d }); }), 2500);
    return () => { live = false; clearTimeout(t); };
  }, [id]);
  const st = loaded && loaded.id === id ? loaded.d : null;

  const todayKey = st ? `${id}:${st.nextAt}` : "";
  const skipped = (() => { try { return !!todayKey && localStorage.getItem(SKIPPED) === todayKey; } catch { return false; } })();
  const want = !!st && !closed && (!st.claimedToday || !!got) && !skipped;
  const turn = usePopupTurn("daily-login", want, POPUP.daily);
  if (!turn || !st) return null;

  const close = () => {
    if (!got) { try { localStorage.setItem(SKIPPED, todayKey); } catch { /* storage blocked */ } }
    setClosed(true);
  };
  const claim = async () => {
    setBusy(true);
    const r = await claimDailyLogin();
    setBusy(false);
    if ("error" in r) { setError(r.error); return; }
    gameAudio.playCoinSound();
    setGot(r);
  };
  const start = st.day - st.cyclePos + 1;   // the streak day the first tile stands for

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[230] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Daily login reward">
        <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={close} aria-hidden />
        <div className="relative w-full sm:max-w-md rounded-t-[2rem] sm:rounded-[2rem] bg-gradient-to-b from-orange-50 to-white text-slate-900 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 shadow-2xl">
          <button onClick={close} aria-label="Close" className="absolute right-4 top-4 w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center"><X className="w-4 h-4" /></button>
          <div className="text-center pr-6 pl-6">
            <p className="text-4xl">🔥</p>
            <h2 className="text-2xl font-black">{got ? `Day ${got.day} collected!` : `Day ${st.day} reward`}</h2>
            <p className="text-sm text-slate-600">
              {got ? "Come back tomorrow to keep your streak going." : st.streak > 0 ? `You're on a ${st.streak}-day streak. Log in every day for bigger rewards.` : "Log in every day: day 7 pays the most."}
            </p>
          </div>

          <ol className="grid grid-cols-7 gap-1.5">
            {st.cycle.map((r, i) => {
              const day = start + i;
              const done = day < st.day || (day === st.day && (st.claimedToday || !!got));
              const today = day === st.day && !done;
              return (
                <li key={i} className={`rounded-2xl py-2 flex flex-col items-center gap-0.5 text-center ${done ? "bg-emerald-100 text-emerald-800" : today ? "bg-orange-400 text-white ring-4 ring-orange-200 animate-pulse" : i === 6 ? "bg-amber-100" : "bg-slate-100"}`}>
                  <span className="text-[10px] font-black">Day {day}</span>
                  <span className="text-lg leading-none">{done ? "✓" : r.item ? "🖼️" : "💵"}</span>
                  <span className="text-[10px] font-black leading-tight">{rewardShort(r, city)}</span>
                </li>
              );
            })}
          </ol>

          {got ? (
            <div className="rounded-2xl bg-white border border-emerald-200 p-3 text-center space-y-1">
              <p className="font-black text-emerald-700">{[got.gems || got.aed ? `+${formatMoney((got.gems ?? 0) + (got.aed ?? 0), city, { full: true })}` : "", got.xp ? `+${got.xp} season XP` : ""].filter(Boolean).join(" · ")}</p>
              {got.items.map((i) => <p key={i} className="text-sm font-bold">Unlocked: {itemById(i)?.name ?? i} <Link href="/store" className="underline text-fuchsia-700" onClick={close}>wear it</Link></p>)}
              {got.milestone && <p className="text-sm font-black text-orange-600">Milestone reached: {got.day} days in a row! 🎉</p>}
            </div>
          ) : (
            <>
              {error && <p className="text-sm font-bold text-rose-600 text-center">{error}</p>}
              <button onClick={() => void claim()} disabled={busy} className="w-full h-14 rounded-2xl bg-orange-500 text-white text-lg font-black shadow-lg shadow-orange-300 disabled:opacity-60">
                {busy ? "Collecting…" : `Collect ${rewardShort(st.cycle[st.cyclePos - 1], city)}`}
              </button>
            </>
          )}

          <p className="text-[11px] text-slate-500 text-center">
            {st.nextMilestone ? `${st.nextMilestone}-day milestone: ${rewardShort(st.milestones[String(st.nextMilestone)], city)} and more. ` : ""}
            {st.saversLeft > 0 ? "Miss one day this month and your streak is saved." : "Your streak saver is used this month."}
          </p>
          {got && <button onClick={close} className="w-full h-12 rounded-2xl bg-slate-900 text-white font-black">Nice!</button>}
          {!got && <Link href="/store" onClick={close} className="block text-center text-xs font-bold text-fuchsia-700 underline flex items-center justify-center gap-1"><ShoppingBag className="w-3.5 h-3.5" /> Spend it in the Store</Link>}
        </div>
      </div>
    </ModalPortal>
  );
}

/** "AED 1M" (in the local currency). Login money is paid in full ("login:" is on earnings.json's full-pay list). */
function rewardShort(r?: LoginReward, city?: Parameters<typeof formatMoney>[1]) {
  if (!r) return "";
  const full = EARN.fullPay.includes("login:");
  const a = (r.aed ? (full ? r.aed : Math.max(1, Math.round(r.aed * EARN.factor))) : 0) + (r.gems ?? 0);
  return a ? formatMoney(a, city) : r.item ? "Frame" : "";
}
