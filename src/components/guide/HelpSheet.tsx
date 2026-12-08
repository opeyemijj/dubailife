"use client";

// "What do I do now?": a help topic as numbered steps, each with a button that goes there (src/lib/help.ts). Opens
// from a ❓ button, the phone's search or Me → Help (all topics), and by itself after something happens to you
// (queueHelp: it waits its turn behind the arrest scene, the cell or anything open, lib/popups).

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { ModalPortal } from "@/components/ui/modal-portal";
import { goFeature } from "@/lib/featureGo";
import { HELP_EVENTS, HELP_TOPICS, hasQueued, helpTopic, openHelp, queueHelp, takeQueued, type HelpTopic } from "@/lib/help";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { useCitizen } from "@/lib/citizenStore";
import { setTipsOn, useTipsOn } from "@/components/guide/Tips";
import { startTour, TOUR_LIST } from "@/components/guide/Walkthrough";
import { gameAudio } from "@/utils/gameAudio";
import { useServices } from "@/lib/cityServices";
import { useLifeLoop } from "@/lib/lifeLoop";

/** Once per thing that happens (this device): falling ill, money held by the police, the visa nearly out. */
function useAutoHelp() {
  const { citizen } = useCitizen();
  const s = useServices(citizen?.id);
  const life = useLifeLoop();
  const ill = s?.illness ? `ill:${s.illness.kind}:${s.illness.since}` : null;
  const held = s?.cases.find((c) => c.status === "open" && c.kind === "transfer");
  const visa = life && life.visaTier !== "GOLDEN" && life.visaDaysLeft <= 5 ? `visa:${life.visaTier}:${life.visaDaysLeft}` : null;
  useEffect(() => {
    const once = (key: string, id: string) => {
      try { const k = `dl-help-${key}`; if (localStorage.getItem(k)) return; localStorage.setItem(k, "1"); } catch { return; }
      queueHelp(id);
    };
    if (ill) once(ill, "sick");
    if (held) once(`case:${held.id}`, "money-held");
    if (visa) once(visa, "visa");
  }, [ill, held, visa]);
}

export function HelpHost() {
  const { citizen } = useCitizen();
  useAutoHelp();
  const [open, setOpen] = useState<{ id: string | null } | null>(null);
  const [queued, setQueued] = useState(false);
  useEffect(() => {
    const show = (e: Event) => { gameAudio.sfx("open"); setOpen({ id: (e as CustomEvent<string | null>).detail }); };
    const q = () => setQueued(hasQueued());
    const t = setTimeout(q, 0);
    window.addEventListener(HELP_EVENTS.OPEN, show); window.addEventListener(HELP_EVENTS.QUEUE, q);
    return () => { clearTimeout(t); window.removeEventListener(HELP_EVENTS.OPEN, show); window.removeEventListener(HELP_EVENTS.QUEUE, q); };
  }, []);
  // Something happened (an arrest…): its help shows when the screen is clear.
  const turn = usePopupTurn("help-queued", queued && !open && !!citizen?.id, POPUP.daily);
  useEffect(() => {
    if (!turn) return;
    const id = takeQueued();
    const t = setTimeout(() => { setQueued(hasQueued()); if (id) setOpen({ id }); }, 0);
    return () => clearTimeout(t);
  }, [turn]);
  if (!open) return null;
  const topic = open.id ? helpTopic(open.id) : null;
  return <HelpSheet topic={topic} onPick={(id) => setOpen({ id })} onClose={() => setOpen(null)} />;
}

function HelpSheet({ topic, onPick, onClose }: { topic: HelpTopic | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const router = useRouter();
  const { citizen } = useCitizen();
  const tipsOn = useTipsOn();
  const go = (to: string) => { gameAudio.playClickSound(); onClose(); void goFeature(to, router.push, citizen?.username); };
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[190] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Help">
        <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} aria-hidden />
        <div className="relative w-full sm:max-w-md max-h-[88dvh] overflow-y-auto bg-white text-slate-900 rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl animate-[sheetUp_0.2s_ease-out]">
          <button onClick={onClose} aria-label="Close" className="absolute right-4 top-4 w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500"><X className="w-4 h-4" /></button>
          {topic ? (
            <>
              <p className="text-4xl">{topic.icon}</p>
              <h2 className="mt-1 text-2xl font-black leading-tight pr-8">{topic.title}</h2>
              <p className="mt-1 text-sm text-slate-500">{topic.why}</p>
              <p className="mt-4 text-xs font-black uppercase tracking-widest text-slate-400">What to do</p>
              <ol className="mt-2 space-y-2.5">
                {topic.steps.map((s, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="w-7 h-7 shrink-0 rounded-full bg-emerald-600 text-white text-sm font-black flex items-center justify-center">{i + 1}</span>
                    <div className="flex-1 min-w-0 pt-0.5">
                      <p className="text-[15px] leading-snug">{s.text}</p>
                      {s.cta && s.go && <button onClick={() => go(s.go!)} className="mt-1.5 h-9 px-4 rounded-full bg-emerald-50 text-emerald-800 text-sm font-black active:scale-95">{s.cta} ›</button>}
                    </div>
                  </li>
                ))}
              </ol>
              <button onClick={() => onPick(null)} className="mt-5 w-full text-sm font-bold text-slate-500">All help topics</button>
            </>
          ) : (
            <>
              <h2 className="text-2xl font-black pr-8">🆘 What do I do?</h2>
              <p className="mt-1 text-sm text-slate-500">Pick what happened. You&apos;ll get the steps and a button to each place.</p>
              <div className="mt-4 grid grid-cols-1 gap-1.5">
                {HELP_TOPICS.map((t) => (
                  <button key={t.id} onClick={() => { gameAudio.playClickSound(); onPick(t.id); }} className="flex items-center gap-3 rounded-2xl bg-slate-50 px-3 py-2.5 text-left active:scale-[0.98]">
                    <span className="text-2xl">{t.icon}</span><span className="flex-1 font-black">{t.title}</span><span className="text-slate-400">›</span>
                  </button>
                ))}
              </div>
              <p className="mt-4 text-xs font-black uppercase tracking-widest text-slate-400">🧭 Show me around again</p>
              <div className="mt-2 grid grid-cols-2 gap-1.5">
                {TOUR_LIST.map((t) => (
                  <button key={t.id} onClick={() => { gameAudio.playClickSound(); onClose(); startTour(t.id); }} className="rounded-2xl bg-emerald-50 px-3 py-2.5 text-left text-sm font-black text-emerald-900 active:scale-[0.98]">{t.steps[0]?.icon} {t.name}</button>
                ))}
                {/* The food games' walkthrough runs inside the game: shown again the next time one starts (CounterBoard). */}
                <button onClick={() => { try { localStorage.removeItem("dl-tour-counter"); } catch { /* storage blocked */ } go("/cafe?play=1"); }} className="rounded-2xl bg-emerald-50 px-3 py-2.5 text-left text-sm font-black text-emerald-900 active:scale-[0.98]">☕ Karak, KFC &amp; McDonald&apos;s</button>
              </div>
              <div className="mt-4 flex items-center justify-between rounded-2xl bg-slate-50 px-3 py-3">
                <span className="text-sm font-bold">💡 Show tips on each screen</span>
                <button onClick={() => setTipsOn(!tipsOn)} className={`w-12 h-7 rounded-full transition-colors ${tipsOn ? "bg-emerald-500" : "bg-slate-300"}`} aria-pressed={tipsOn}>
                  <span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${tipsOn ? "translate-x-6" : "translate-x-1"}`} />
                </button>
              </div>
              <button onClick={() => go("/wiki")} className="mt-3 w-full h-11 rounded-full bg-slate-900 text-white text-sm font-black">📚 The full guide</button>
            </>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}

/** A small "What do I do?" button for a screen where something has gone wrong. */
export function HelpButton({ id, label = "What do I do?", className = "" }: { id: string; label?: string; className?: string }) {
  return (
    <button onClick={(e) => { e.stopPropagation(); openHelp(id); }} className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-amber-100 text-amber-900 text-sm font-black active:scale-95 ${className}`}>
      <span>❓</span>{label}
    </button>
  );
}
