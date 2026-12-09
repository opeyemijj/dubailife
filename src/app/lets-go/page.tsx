"use client";

// Let's go: a tourist's Dubai (owner, 2026-12-09: "tourists don't come to work… let's go on a shopping spree, let's
// go to party at BLU, a yacht party"). The trip's big three to tap straight into, the trip goals in order (each with
// its steps and reward), the hotel room, the visit (30 days: extend it or become a resident) and, when money runs
// low, ways to earn without a job (games, a party, invites) or a job after all. Where a new tourist lands after
// planning their trip (GoalSetup); anyone can open it from the Me menu (lib/features "trip").

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, ChevronDown } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { GoalSteps } from "@/components/goals/GoalSteps";
import { openGoalSetup } from "@/components/goals/GoalSetup";
import { GOALS, goalAed, goalClaimed, goalDone, goalOf, isTourist, stepDone, TOURIST_ORDER, useGoals, type Goal, type GoalStep } from "@/lib/goals";
import { myStay, suiteOf, timeLeft, type Stay } from "@/lib/hotels";
import { extendVisit, FINE_PER_DAY, useVisit, VISIT } from "@/lib/visit";
import { goFeature } from "@/lib/featureGo";
import { gameAudio } from "@/utils/gameAudio";
import { useServerHas } from "@/lib/serverReady";
import { ExploreAppSetup } from "@/components/pwa/AppSetup";

/** The big three (the owner's words), each opening the next thing to do for its goal. */
const BIG = [
  { goal: "shop", label: "Let's go on a shopping spree", where: "The Dubai Mall", bg: "from-pink-500 to-rose-600" },
  { goal: "party", label: "Let's go party at BLU", where: "BLU Dubai, Downtown", bg: "from-violet-600 to-indigo-700" },
  { goal: "yacht", label: "Let's go to a yacht party", where: "Dubai Harbour", bg: "from-sky-500 to-cyan-600" },
];
/** Ways to earn as a visitor (no job needed). */
const EARN = [
  { icon: "🎮", label: "Play games for prizes", go: "/play" },
  { icon: "🎉", label: "Host a party", go: "phone:invites" },
  { icon: "➕", label: "Invite friends", go: "invite:" },
];

export default function LetsGoPage() {
  const { citizen } = useRequireCitizen();
  const router = useRouter();
  const { status } = useGoals(citizen?.id);
  const { visit } = useVisit(citizen?.id);
  const [stay, setStay] = useState<Stay | null | undefined>(undefined);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => { void myStay().then((r) => setStay(r.data ?? null)); }, []);

  const tourist = isTourist(status);
  // Tourist goals need their migration (lib/serverReady).
  const touristReady = useServerHas("tourist");
  const order = (tourist && status?.order ? status.order : TOURIST_ORDER).map(goalOf).filter((g): g is Goal => !!g);
  const now = order.find((g) => !goalClaimed(status, g.id));
  const shown = openId ?? now?.id ?? null;
  const nextStep = (id: string) => {
    const g = goalOf(id);
    return g && (g.steps as GoalStep[]).find((s) => !stepDone(status, s));
  };
  const low = (citizen?.balance ?? 0) < GOALS.tourist.lowMoney;

  const go = async (to: string) => {
    gameAudio.playClickSound();
    const r = await goFeature(to, router.push, citizen?.username);
    if (r === "copied") setNote("Invite link copied. Send it to a friend!");
  };
  const extend = async () => {
    if (!visit) return;
    if (!window.confirm(`Extend your visit by ${VISIT.days} days for AED ${visit.fee.toLocaleString()}?`)) return;
    setBusy(true);
    const r = await extendVisit();
    setBusy(false);
    if (r.error) { setNote(r.error); return; }
    gameAudio.playCoinSound();
    setNote(`Your visit is extended by ${VISIT.days} days. Enjoy Dubai!`);
  };

  return (
    <main className="relative min-h-[100dvh] bg-slate-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-72 bg-gradient-to-b from-amber-500/25 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-[max(1.25rem,env(safe-area-inset-top))] space-y-4">
        <header className="flex items-center gap-3">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <div className="flex-1">
            <h1 className="text-2xl font-black leading-tight">Let&apos;s go! 🌴</h1>
            <p className="text-xs text-white/60">Your Dubai trip{citizen?.balance != null ? ` · AED ${citizen.balance.toLocaleString()} to spend` : ""}</p>
          </div>
        </header>

        {/* No plan yet: the trip goals first. */}
        {status && !status.order && touristReady && (
          <button onClick={() => openGoalSetup("tourist")} className="w-full rounded-3xl bg-amber-400 text-slate-950 p-4 text-left">
            <p className="text-lg font-black">🗺️ Plan your trip</p>
            <p className="text-sm font-semibold">Choose what you want to do in Dubai, in your order. Every goal pays AED and XP.</p>
          </button>
        )}

        {/* The big three. */}
        <section className="space-y-2">
          {BIG.map((b) => {
            const g = goalOf(b.goal)!;
            const step = nextStep(b.goal);
            const done = goalClaimed(status, g.id) || (!!status && goalDone(status, g));
            return (
              <button key={b.goal} onClick={() => void go(step?.href ?? (g.steps[0] as GoalStep).href ?? "/explore")}
                className={`w-full rounded-3xl bg-gradient-to-br ${b.bg} p-4 text-left shadow-xl flex items-center gap-3`}>
                <span className="text-4xl">{g.icon}</span>
                <span className="flex-1 min-w-0">
                  <span className="block text-lg font-black leading-tight">{b.label}</span>
                  <span className="block text-xs text-white/80 font-semibold">{done ? "Done ✓ · go again any time" : step ? step.title : b.where}</span>
                </span>
                <span className="font-black">›</span>
              </button>
            );
          })}
        </section>

        {note && <p className="rounded-2xl bg-white/10 px-4 py-2 text-sm font-bold" role="status">{note}</p>}

        {/* Your room. */}
        {stay !== undefined && (
          stay ? (
            <Link href={`/hotel/${stay.id}`} className="block rounded-3xl bg-white/[0.06] border border-white/10 p-4">
              <p className="text-xs font-black uppercase tracking-widest text-amber-300">Your room</p>
              <p className="font-black">{suiteOf(stay.suite)?.icon} {suiteOf(stay.suite)?.name} · {stay.hotel_name}</p>
              <p className="text-sm text-white/70">Room {stay.room} · {timeLeft(stay)} · {stay.status === "booked" ? "Check in ›" : "Go up ›"}</p>
            </Link>
          ) : tourist ? (
            <Link href="/hotels" className="block rounded-3xl bg-white/[0.06] border border-amber-400/40 p-4">
              <p className="font-black">🏨 You need somewhere to sleep</p>
              <p className="text-sm text-white/70">Your hotel stay has ended. Book a room ›</p>
            </Link>
          ) : null
        )}

        {/* The visit: extend it near the end, or become a resident. */}
        {tourist && visit && (
          <section className={`rounded-3xl p-4 space-y-2 ${visit.daysLeft <= 0 ? "bg-rose-500/15 border border-rose-400/40" : visit.canExtend ? "bg-amber-500/15 border border-amber-400/40" : "bg-white/[0.06] border border-white/10"}`}>
            <p className="text-xs font-black uppercase tracking-widest text-white/60">🛬 Your visit</p>
            <p className="font-black">
              {visit.daysLeft > 0 ? `${visit.daysLeft} day${visit.daysLeft === 1 ? "" : "s"} left` : `Over by ${-visit.daysLeft} day${visit.daysLeft === -1 ? "" : "s"}`}
            </p>
            <p className="text-sm text-white/70">
              {visit.daysLeft <= 0
                ? `Extend it now: AED ${visit.fee.toLocaleString()} (the fee plus AED ${FINE_PER_DAY} for each day over). Or stay for good as a resident.`
                : visit.canExtend
                  ? `Staying longer? Extend it by ${VISIT.days} days, or move here as a resident.`
                  : `You can extend it from ${VISIT.opensDaysBefore} days before it ends, or move here as a resident any time.`}
            </p>
            <div className="flex gap-2">
              {visit.canExtend && (
                <button onClick={() => void extend()} disabled={busy} className="flex-1 h-11 rounded-2xl bg-amber-400 text-slate-950 text-sm font-black disabled:opacity-60">
                  {busy ? "Extending…" : `Extend · AED ${visit.fee.toLocaleString()}`}
                </button>
              )}
              <button onClick={() => openGoalSetup("resident")} className="flex-1 h-11 rounded-2xl bg-white/10 text-sm font-black">🏙️ Become a resident</button>
            </div>
          </section>
        )}

        {/* Money running low: earn without a job, or get one. */}
        {low && (
          <section className="rounded-3xl bg-white/[0.06] border border-white/10 p-4 space-y-2">
            <p className="font-black">💸 Running low?</p>
            <p className="text-sm text-white/70">Earn as a visitor, no job needed:</p>
            <div className="grid grid-cols-3 gap-2">
              {EARN.map((e) => (
                <button key={e.label} onClick={() => void go(e.go)} className="rounded-2xl bg-white/10 p-2 text-center">
                  <span className="block text-2xl">{e.icon}</span>
                  <span className="block text-[11px] font-black leading-tight mt-1">{e.label}</span>
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={() => openGoalSetup("resident")} className="flex-1 h-10 rounded-2xl bg-white/10 text-xs font-black">💼 Get a job (become a resident)</button>
              <Link href="/wallet" className="flex-1 h-10 rounded-2xl bg-emerald-500 text-xs font-black flex items-center justify-center">Add money</Link>
            </div>
          </section>
        )}

        {/* The trip goals, in order. */}
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-black uppercase tracking-wider text-white/60">Your trip goals</h2>
            {tourist && <button onClick={() => openGoalSetup("tourist")} className="text-xs font-black text-amber-300">Change order</button>}
          </div>
          {!status ? <p className="text-center text-white/50 py-6">Loading your trip…</p> : (
            <ol className="space-y-2">
              {order.map((g, i) => {
                const claimed = goalClaimed(status, g.id);
                const ready = !claimed && goalDone(status, g);
                const done = g.steps.filter((s) => stepDone(status, s)).length;
                const open = shown === g.id;
                return (
                  <li key={g.id} className={`rounded-3xl ${open ? "bg-white text-slate-900" : "bg-white/5 border border-white/10"}`}>
                    <button onClick={() => setOpenId(open ? "" : g.id)} className="w-full flex items-center gap-3 p-3 text-left">
                      <span className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center font-black text-sm ${claimed ? "bg-teal-500 text-white" : open ? "bg-amber-50 text-amber-700" : "bg-white/10"}`}>{claimed ? <Check className="w-4 h-4" /> : i + 1}</span>
                      <span className="text-xl">{g.icon}</span>
                      <span className="flex-1 min-w-0">
                        <span className="block font-black leading-tight">{g.title}</span>
                        <span className={`block text-xs ${open ? "text-slate-500" : "text-white/50"}`}>
                          {claimed ? "Done" : ready ? "Ready to collect 🎁" : `${done}/${g.steps.length} · AED ${goalAed(g).toLocaleString()} + ${g.xp} XP`}
                        </span>
                      </span>
                      <ChevronDown className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`} />
                    </button>
                    {open && (
                      <div className="px-3 pb-3 space-y-2">
                        <p className="text-sm text-slate-600">{g.why}</p>
                        <GoalSteps goal={g} status={status} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
      <BottomNav />
      {/* A tourist's trip is planned: the app and notifications next (as a resident gets after the first shift). */}
      {tourist && <ExploreAppSetup />}
    </main>
  );
}

