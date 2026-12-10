"use client";

// Setting your goals: shown once to every signed-in player who hasn't made a plan yet (straight after signup
// for new players, on next login for everyone else), and again whenever they choose to change the order.
// Over the rooftop scene: straight to the goals in order (a home and a job first, a license before a car),
// then a new plan heads straight out to the city. New players see it once they've decorated.
// Two sets (owner, 2026-12-09): Resident (live and work here: the goals above) or Tourist (a visit: your hotel,
// shopping, BLU, a yacht, the sights). A new resident goes on to their first job; a new tourist to "Let's go"
// (/lets-go: shopping, a party, a yacht), never to work. A tourist who picks Resident later chooses a home first.

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Check, Lock, X } from "lucide-react";
import { isNewCitizen, updateCitizen, useCitizen } from "@/lib/citizenStore";
import { goalClaimed, goalDone, goalOf, orderFor, orderProblem, pathOf, pinnedFor, setGoals, useGoals, type GoalId, type GoalPath } from "@/lib/goals";
import { gameAudio } from "@/utils/gameAudio";
import { noteShiftDone, useFirstShiftDone } from "@/lib/firstDay";
import { BLUEPRINT, saveBlueprint, syncLife, useLifeLoop, type Blueprint } from "@/lib/lifeLoop";
import { VISIT } from "@/lib/visit";
import { useServerHas } from "@/lib/serverReady";
import { POPUP, usePopupTurn, useScreenBusy } from "@/lib/popups";

const PlanScene = dynamic(() => import("./PlanScene").then((m) => m.PlanScene), { ssr: false });

/** Open the goal order to change it (from the Goals page or the Next step card), on a set of goals if given. */
export const openGoalSetup = (path?: GoalPath | unknown, opts?: { next?: string }) =>
  window.dispatchEvent(new CustomEvent("dubai:goal-setup", {
    detail: { path: path === "tourist" || path === "resident" ? path : undefined, next: opts?.next },
  }));
/** The homes a tourist can choose from when they become a resident (as at signup). */
const FIRST_HOMES = ["bed_space", "studio", "one_bedroom"];
let exploreAsked = false;

// Not over signup, the landing page or the account screens.
const QUIET = /^\/($|onboarding|auth|reset-password|verify-email|s\/|admin)/;

export function GoalSetup() {
  const { citizen } = useCitizen();
  const route = usePathname() ?? "/";
  const router = useRouter();
  const { status } = useGoals(citizen?.id);
  const [editing, setEditing] = useState(false);
  const [order, setOrder] = useState<GoalId[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // Which set is showing: chosen here, or opened on one (the hotel room opens Tourist), else the plan's own set,
  // else how they arrived (a home or a hotel).
  const [picked, setPicked] = useState<GoalPath | null>(null);
  // Where a resident's plan (or "Set later") goes next when the opener says so: the house's guide sends a new
  // player to their first shift (owner, 2026-12-10), whatever day it is.
  const [next, setNext] = useState<string | null>(null);
  // Becoming a resident without a home yet: a home to choose before the plan is saved.
  const life = useLifeLoop();
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => { if (editing && !life) void syncLife(); }, [editing, life]);
  // A new player before their first shift: the plan leads on to the first job (after moving in and decorating).
  const preShift = !useFirstShiftDone(citizen);
  // The tourist goals need their migration (lib/serverReady); until then, the resident goals only.
  const touristReady = useServerHas("tourist");

  useEffect(() => {
    const open = (e: Event) => {
      setEditing(true); setOrder(null); setNote(null); setDismissed(false); setHome(null);
      const d = (e as CustomEvent).detail as { path?: GoalPath; next?: string } | undefined;
      setPicked(d?.path ?? null);
      setNext(d?.next ?? null);
    };
    window.addEventListener("dubai:goal-setup", open);
    return () => window.removeEventListener("dubai:goal-setup", open);
  }, []);

  const firstTime = !!status && !status.order;
  // A new player who reached the map without setting goals in the house (owner, 2026-12-10, the house's guide opens
  // them first): the first map visit asks, straight away, then the first shift. Once, so "Set later" sticks.
  const houseDone = !(citizen?.decorFirst && isNewCitizen(citizen));
  useEffect(() => {
    let configured = false;
    try { configured = !!localStorage.getItem("dubai_goals_configured"); } catch { /* storage blocked */ }
    if (exploreAsked || configured || !citizen?.id || !firstTime || !preShift || !houseDone || !route.startsWith("/explore")) return;
    exploreAsked = true;
    openGoalSetup();
  }, [citizen?.id, firstTime, preShift, houseDone, route]);
  // Shown by itself the first time (it waits its turn, lib/popups); opened by the player to edit, straight away
  // (and nothing else opens over it meanwhile).
  const autoShow = !editing && !dismissed && firstTime && !!citizen?.id && !QUIET.test(route)
    && !(citizen?.decorFirst && isNewCitizen(citizen));
  const popupTurn = usePopupTurn("goal-setup", autoShow, POPUP.daily);
  useScreenBusy(editing);
  // A new player decorates first (src/components/home/MoveInGuide.tsx); the goals follow.
  if (citizen?.decorFirst && isNewCitizen(citizen) && firstTime && !editing) return null;
  if (!citizen?.id || !status || QUIET.test(route) || !(firstTime || editing)) return null;
  if (dismissed && !editing) return null;
  if (!editing && !popupTurn) return null;
  const mine = pathOf(status.order);
  const path: GoalPath = !touristReady && mine !== "tourist" ? "resident" : picked ?? mine ?? (citizen.arrivedAs === "tourist" ? "tourist" : "resident");
  const list = order ?? (mine === path ? status.order : null) ?? orderFor(path);
  const pins = pinnedFor(path);
  const pinned = (id: string) => pins.includes(id);
  // A tourist becoming a resident needs somewhere to live: a home to choose (the Blueprint), as at signup.
  const needsHome = path === "resident" && !!life && !life.blueprint;
  const choosePath = (p: GoalPath) => { if (p === path) return; gameAudio.playClickSound(); setPicked(p); setOrder(null); setNote(null); setHome(null); };

  const move = (i: number, d: -1 | 1) => {
    const next = list.slice();
    [next[i], next[i + d]] = [next[i + d], next[i]];
    const problem = orderProblem(next);
    if (problem) { setNote(problem); return; }
    gameAudio.playClickSound();
    setNote(null);
    setOrder(next);
  };
  const lock = async () => {
    if (path === "resident" && mine === "tourist" && !life) { setNote("One moment…"); void syncLife(); return; }
    if (needsHome && !home) { setNote("Choose a home first: you'll live there as a resident."); return; }
    setBusy(true);
    if (needsHome && home) {
      const err = await saveBlueprint({ ...(BLUEPRINT.default as Blueprint), housing: home });
      if (err) { setBusy(false); setNote(err); return; }
      const h = BLUEPRINT.housing.find((x) => x.id === home);
      if (h) updateCitizen((c) => ({ ...c, home: `${h.label}, ${h.area.split(" · ")[0]}`, arrivedAs: "resident" }));
    }
    const r = await setGoals(list);
    setBusy(false);
    if (r.error) { setNote(r.error); return; }
    gameAudio.playCoinSound();
    const switched = !!mine && mine !== path;
    close(path === "tourist" ? (firstTime || switched ? "/lets-go" : null) : switched ? "/home" : undefined);
  };
  // "Set later" or ✕: a new player still goes on to what comes next (a resident's first shift, a tourist's trip page);
  // anyone else just closes it.
  const skip = () => close(path === "tourist" ? (firstTime ? "/lets-go" : null) : undefined);
  /** `to`: where a new plan goes next (null: stay here; undefined: a new resident's first job, as before). */
  const close = (to?: string | null) => {
    setEditing(false);
    setOrder(null);
    setDismissed(true);
    setPicked(null);
    setNext(null);
    if (typeof window !== "undefined") {
      try { localStorage.setItem("dubai_goals_configured", "true"); } catch {}
      window.dispatchEvent(new CustomEvent("dubai:goal-setup-completed"));
    }
    if (to) {
      // A tourist's trip starts with fun, not a shift: the first day's quiet time ends here as it does after a shift.
      if (to === "/lets-go") noteShiftDone();
      if (!route.startsWith(to)) router.push(to);
      return;
    }
    if (to === null) return;
    if (next && path === "resident") { if (!route.startsWith(next)) router.push(next); return; }
    if (preShift && path === "resident" && !route.startsWith("/first-job")) router.push("/first-job");
  };
  return (
    <div className="fixed inset-0 z-[205] bg-slate-950 text-white" role="dialog" aria-modal="true" aria-label="Your Dubai plan">
      <PlanScene look={citizen.look} celebrating={false} />
      <div className="absolute inset-0 bg-gradient-to-b from-slate-950/70 via-transparent to-slate-950/90 pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 top-[max(1rem,env(safe-area-inset-top))] flex flex-col justify-end p-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="max-w-md w-full mx-auto">
          <div className="rounded-[28px] bg-white text-slate-900 p-4 space-y-2 shadow-2xl max-h-[78vh] flex flex-col relative">
            <div className="px-1 flex items-start justify-between gap-2">
              <div>
                <h2 className="text-xl font-black leading-tight">
                  {firstTime ? (path === "tourist" ? "Your Dubai trip! What do you want to do?" : "Let's get busy in Dubai! What are your goals?") : "Put your goals in order"}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {firstTime ? "Put them in the order you want. " : ""}{path === "tourist" ? "Your hotel comes first." : "A home and a job come first."} Move the rest with the arrows.
                </p>
              </div>
              <button
                type="button"
                onClick={skip}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {/* Living here or visiting: the resident goals or the tourist ones. */}
            {touristReady && <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-slate-100 p-1" role="radiogroup" aria-label="Resident or tourist">
              {([["resident", "🏙️ Resident", "Live and work here"], ["tourist", "🧳 Tourist", "Visit and have fun"]] as const).map(([id, label, sub]) => (
                <button key={id} role="radio" aria-checked={path === id} onClick={() => choosePath(id)}
                  className={`rounded-xl px-2 py-1.5 text-left transition-colors ${path === id ? "bg-white shadow-sm" : "text-slate-500"}`}>
                  <span className="block text-sm font-black leading-tight">{label}</span>
                  <span className="block text-[10px] font-semibold leading-tight">{sub}</span>
                </button>
              ))}
            </div>}
            {mine === "tourist" && path === "resident" && (
              <p className="text-[11px] font-semibold text-slate-600 px-1">Becoming a resident ends your visit: you&apos;ll rent a home and can get a job.</p>
            )}
            {mine === "resident" && path === "tourist" && (
              <p className="text-[11px] font-semibold text-slate-600 px-1">As a tourist you&apos;re here on a {VISIT.days}-day visit. Your home and job stay yours.</p>
            )}
            {needsHome && (
              <div className="space-y-1 px-0.5">
                <p className="text-xs font-black text-slate-700">Where will you live?</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {BLUEPRINT.housing.filter((h) => FIRST_HOMES.includes(h.id)).map((h) => (
                    <button key={h.id} onClick={() => { setHome(h.id); setNote(null); }}
                      className={`rounded-xl p-2 text-left border-2 ${home === h.id ? "border-teal-500 bg-teal-50" : "border-slate-100 bg-slate-50"}`}>
                      <span className="block text-lg leading-none">{h.icon}</span>
                      <span className="block text-[11px] font-black leading-tight mt-1">{h.label}</span>
                      <span className="block text-[10px] text-slate-500">AED {h.monthly.toLocaleString()}/mo</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <ol className="space-y-1.5 overflow-y-auto pr-1">
              {list.map((id, i) => {
                const g = goalOf(id)!;
                const done = goalClaimed(status, id) || goalDone(status, g);
                const fixed = pinned(id);
                return (
                  <li key={id} className={`flex items-center gap-2.5 rounded-2xl p-2 ${fixed ? "bg-teal-50" : "bg-slate-50"}`}>
                    <span className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-sm font-black ${done ? "bg-teal-600 text-white" : "bg-white text-teal-700 border border-teal-200"}`}>{done ? <Check className="w-4 h-4" /> : i + 1}</span>
                    <span className="text-lg">{g.icon}</span>
                    <span className="flex-1 min-w-0 text-sm font-bold leading-tight">{g.title}</span>
                    {fixed ? <Lock className="w-4 h-4 text-teal-600 mr-2" aria-label="Fixed" /> : (
                      <span className="flex gap-1">
                        <button aria-label={`Move ${g.title} up`} disabled={i <= pins.length} onClick={() => move(i, -1)} className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                        <button aria-label={`Move ${g.title} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)} className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
            <p className="text-xs font-bold text-amber-700 min-h-4 px-1" aria-live="polite">{note}</p>
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={skip}
                className="h-12 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 font-black text-slate-700 transition-colors cursor-pointer"
              >
                {editing ? "Cancel" : "Set later"}
              </button>
              <button
                onClick={lock}
                disabled={busy}
                className="flex-1 h-12 rounded-2xl bg-teal-600 hover:bg-teal-700 text-white font-black disabled:opacity-60 transition-colors cursor-pointer"
              >
                {busy ? "Saving…" : editing && status.order && mine === path ? "Save my order"
                  : path === "tourist" ? (firstTime || mine !== path ? "Lock in my trip · let's go!" : "Save my order")
                  : mine === "tourist" ? "Become a resident"
                  : next === "/explore" ? "Lock in my plan · explore Dubai" : preShift || next ? "Lock in my plan · now my first job" : "Lock in my plan"}
              </button>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
}
