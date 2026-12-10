"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { updateCitizen, useCitizen } from "@/lib/citizenStore";
import { FIRST_JOBS, noteShiftDone, guestPay, guestShift, saveGuestShift, trackGuestStep, type FirstJob as JobId } from "@/lib/firstDay";
import dynamic from "next/dynamic";
import { gameAudio } from "@/utils/gameAudio";
import { ModalPortal } from "@/components/ui/modal-portal";
import { firstJobSpot } from "./firstJobSpot";
// Heavy (3D and the games): loaded only when needed, so the page itself opens at once after moving in.
const KarakRush = dynamic(() => import("@/components/counter/KarakRush").then((m) => m.KarakRush), { ssr: false });
const KitchenRush = dynamic(() => import("@/components/counter/KitchenRush").then((m) => m.KitchenRush), { ssr: false });
const FirstJobTrip = dynamic(() => import("./FirstJobTrip").then((m) => m.FirstJobTrip), { ssr: false });
import { openPhone } from "@/components/layout/PhoneOverlay";
import { openGoalSetup } from "@/components/goals/GoalSetup";
import { useGoals } from "@/lib/goals";

/** "Work your first job now" (owner, 2026-12-09): after moving in, a new player picks the Karak café, KFC or
 *  McDonald's and goes straight into the shift (or takes a taxi or the metro there first, FirstJobTrip, if they
 *  like), or looks at every other job on the phone (decorator, promoter, doctor, lawyer, police, players' businesses).
 *  Logged out, it's sign-up first now; a guest shift saved on this device from before still shows its card. */
/** The shift's page, marked as a first shift: it goes home after (where Day 1 carries on). */
const WANTS_JOBS = "dl_wants_other_jobs";
const firstShiftHref = (href: string) => `${href}${href.includes("?") ? "&" : "?"}first=1`;

export function FirstJob() {
  const router = useRouter();
  const { citizen, hydrated } = useCitizen();
  const [job, setJob] = useState<JobId | null>(null);
  const [trip, setTrip] = useState<JobId | null>(null);
  const [hired, setHired] = useState<{ stars: number; aed: number } | null>(null);
  const signedIn = hydrated && !!citizen?.id;
  // Logged out (owner, 2026-12-11: "Get started" comes here, no account needed): the food jobs are open to try;
  // a guest shift already worked on this device shows its card (sign up to collect the pay).
  useEffect(() => {
    if (!hydrated || citizen?.id) return;
    const s = guestShift();
    if (!s) return;
    const t = setTimeout(() => setHired({ stars: s.stars, aed: s.aed }), 0);
    return () => clearTimeout(t);
  }, [hydrated, citizen?.id]);
  // Other jobs (decorator, promoter, doctor…) mean an application and an interview: the account first.
  const [askAccount, setAskAccount] = useState(false);
  const otherJobs = () => {
    gameAudio.playClickSound();
    if (signedIn) { openPhone("jobs"); return; }
    setAskAccount(true);
  };
  // Signed up from here to apply: the Jobs app opens when they're back on this page (after moving in and the goals).
  useEffect(() => {
    if (!signedIn) return;
    let want = false;
    try { want = localStorage.getItem(WANTS_JOBS) === "1"; localStorage.removeItem(WANTS_JOBS); } catch { /* storage blocked */ }
    if (!want) return;
    const t = setTimeout(() => openPhone("jobs"), 600);
    return () => clearTimeout(t);
  }, [signedIn]);
  // Goals before the first shift (owner, 2026-12-09): they're set at home after decorating (app/home); a player
  // who reaches this page without having seen them gets them here first, then the jobs.
  const { status: goals } = useGoals(citizen?.id);
  const askedGoals = useRef(false);
  useEffect(() => {
    if (!signedIn || !goals || goals.order || askedGoals.current) return;
    askedGoals.current = true;
    // Already shown (usually at home, after decorating) and closed: not again here.
    try { if (localStorage.getItem("dubai_goals_configured")) return; } catch { /* storage blocked */ }
    openGoalSetup();
  }, [signedIn, goals]);
  // "Not now" (owner, 2026-12-10): the first day opens up as after a shift; on the map, the app and notifications.
  const notNow = () => {
    gameAudio.playClickSound();
    noteShiftDone();
    router.push("/explore");
  };
  // Getting there is part of the first day (owner, 2026-12-10): a taxi, the metro or a walk, every time.
  const pick = (id: JobId) => {
    gameAudio.playClickSound();
    setTrip(id);
  };
  // In the shop: a player is now there on the map too, then the real shift; a guest plays it here.
  const arrived = (skipped: boolean) => {
    const j = FIRST_JOBS.find((x) => x.id === trip);
    if (!j) return;
    if (signedIn) {
      if (!skipped) { const at = firstJobSpot(j); updateCitizen((c) => ({ ...c, location: { ...at, placeId: j.place } })); }
      router.push(firstShiftHref(j.href));
      return;
    }
    setTrip(null);
    setJob(j.id);
    trackGuestStep("started");
  };
  const tripJob = FIRST_JOBS.find((x) => x.id === trip);
  // The shift is over: keep it for when they sign up, and offer the free account once they've seen their result.
  const done = (r: { aed: number; stars: number }) => {
    if (!job) return;
    saveGuestShift({ job, stars: r.stars, aed: r.aed, at: Date.now() });
    trackGuestStep("finished");
    setTimeout(() => setHired({ stars: r.stars, aed: r.aed }), 1800);
  };
  const close = () => { setJob(null); if (hired) router.push("/?signup=true"); };

  return (
    <main className="min-h-[100dvh] bg-gradient-to-b from-amber-50 to-orange-100 text-slate-900 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-10">
      <div className="max-w-md mx-auto space-y-4">
        <header className="flex items-center gap-3">
          <Link href={signedIn ? "/home" : "/"} className="w-10 h-10 rounded-full bg-white shadow flex items-center justify-center" aria-label="Back"><ArrowLeft className="w-4 h-4" /></Link>
          <div>
            <p className="text-xs font-black uppercase tracking-widest text-amber-700">Welcome to Dubai</p>
            <h1 className="text-2xl font-black leading-tight">Work your first job now</h1>
          </div>
        </header>
        <p className="text-sm text-slate-600">Earn your first money in Dubai{signedIn ? "" : ", no account needed"}. Pick a place, then get there by taxi, metro or on foot. A shift takes about 2 minutes and you&apos;re paid by how well you serve.</p>
        <div className="space-y-3">
          {FIRST_JOBS.map((j) => (
            <button key={j.id} onClick={() => pick(j.id)} className="w-full flex items-center gap-4 rounded-3xl bg-white p-4 text-left shadow-md active:scale-[0.99] transition-transform">
              <span className="w-14 h-14 rounded-2xl bg-amber-100 flex items-center justify-center text-3xl shrink-0">{j.icon}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-black text-lg leading-tight">{j.name}</span>
                <span className="block text-xs text-slate-500">{j.blurb}</span>
              </span>
              <span className="shrink-0 rounded-full bg-emerald-600 text-white text-xs font-black px-3 py-2">Work a shift</span>
            </button>
          ))}
        </div>
        {/* Not into food? Every other job is on the phone's Jobs app. */}
        <button onClick={otherJobs} className="w-full flex items-center gap-4 rounded-3xl bg-white/70 border-2 border-dashed border-amber-300 p-4 text-left active:scale-[0.99] transition-transform">
          <span className="w-14 h-14 rounded-2xl bg-sky-100 flex items-center justify-center text-3xl shrink-0">🔎</span>
          <span className="flex-1 min-w-0">
            <span className="block font-black text-lg leading-tight">Look for other jobs</span>
            <span className="block text-xs text-slate-500">Interior decorator, club promoter, metro, retail, police, doctor, lawyer and players&apos; businesses</span>
          </span>
          <span className="shrink-0 text-slate-400 font-black">›</span>
        </button>
        {signedIn && (
          <button onClick={notNow} className="w-full h-11 rounded-2xl text-sm font-bold text-slate-500 hover:bg-white/60">Not now · explore Dubai first</button>
        )}
      </div>

      {tripJob && <FirstJobTrip job={tripJob} look={citizen?.look} onArrived={arrived} onCancel={() => setTrip(null)} />}
      {job === "karak" && <KarakRush demo={{ day: 1 }} onResult={done} onClose={close} />}
      {(job === "kfc" || job === "mcd") && <KitchenRush kitchen={job} demo={{ level: 1 }} onResult={done} onClose={close} />}

      {askAccount && (
        <ModalPortal>
          <div className="fixed inset-0 z-[400] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Create your free account to apply" onClick={() => setAskAccount(false)}>
            <div className="w-full sm:max-w-sm rounded-[2rem] bg-white p-6 text-center space-y-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <p className="text-5xl">💼</p>
              <h2 className="text-2xl font-black">Apply for the bigger jobs</h2>
              <p className="text-sm text-slate-600">Decorator, club promoter, doctor, lawyer and more pay better, and each starts with an application and an interview. Create your free account (just your email and a username) to apply.</p>
              <button onClick={() => { gameAudio.playConfirmSound(); try { localStorage.setItem(WANTS_JOBS, "1"); } catch { /* storage blocked */ } router.push("/?signup=true"); }} className="w-full h-12 rounded-2xl bg-emerald-600 text-white font-black">Create my free account</button>
              <button onClick={() => { gameAudio.playClickSound(); setAskAccount(false); }} className="w-full h-11 rounded-2xl bg-amber-100 font-black text-amber-900">🍳 Try a kitchen shift first (no account)</button>
              <button onClick={() => { gameAudio.playClickSound(); router.push("/?login=true"); }} className="text-xs font-bold text-slate-500">I already have an account · Log in</button>
            </div>
          </div>
        </ModalPortal>
      )}
      {hired && (
        <ModalPortal>
          <div className="fixed inset-0 z-[400] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Create your free account">
            <div className="w-full sm:max-w-sm rounded-[2rem] bg-white p-6 text-center space-y-3 shadow-2xl">
              <p className="text-5xl">🪪</p>
              <h2 className="text-2xl font-black">{hired.stars > 0 ? "You're hired!" : "Good first try!"}</h2>
              <p className="text-sm text-slate-600">
                {guestPay(hired) > 0
                  ? `Your pay for this shift (AED ${guestPay(hired).toLocaleString()}) is waiting for you. To collect it and carry on in Dubai, create your free account (just your email and a username) or log in.`
                  : "Your job is waiting for you. To carry on in Dubai, create your free account: just your email and a username."}
              </p>
              <button onClick={() => { gameAudio.playConfirmSound(); router.push("/?signup=true"); }} className="w-full h-12 rounded-2xl bg-emerald-600 text-white font-black">Create my free account</button>
              {/* No "Work another shift first" (owner, 2026-12-09): the shift is the taste, the account is the way on. */}
              <button onClick={() => { gameAudio.playClickSound(); router.push("/?login=true"); }} className="text-xs font-bold text-slate-500">I already have an account · Log in</button>
            </div>
          </div>
        </ModalPortal>
      )}
    </main>
  );
}
