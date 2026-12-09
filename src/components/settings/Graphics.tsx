"use client";

// Choosing the graphics level (lib/quality): High is the game as it's always looked; Medium nearly the same, lighter
// on the battery; Low is the battery saver. Asked once after you log in (GraphicsChoice), and in Settings any time
// (GraphicsSetting), where Auto is also offered: it picks for this phone and turns down by itself if it struggles.

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ModalPortal } from "@/components/ui/modal-portal";
import { useCitizen } from "@/lib/citizenStore";
import { recommendedTier } from "@/lib/device";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { hasChosenQuality, setQualitySetting, useQualitySetting, useTier, type QualitySetting, type Tier } from "@/lib/quality";
import { gameAudio } from "@/utils/gameAudio";

export const LEVELS: Array<{ id: Tier; name: string; icon: string; about: string }> = [
  { id: "high", name: "High", icon: "✨", about: "The full look. Best on newer phones; uses the most battery." },
  { id: "balanced", name: "Medium", icon: "⚖️", about: "Nearly the same look, about a third lighter on the battery." },
  { id: "saver", name: "Low", icon: "🔋", about: "Battery saver: simpler graphics, longest battery, smoothest on older phones." },
];
export const levelName = (t: Tier) => LEVELS.find((l) => l.id === t)?.name ?? t;

export function Options({ value, recommended, onPick, auto }: { value: QualitySetting; recommended: Tier | null; onPick: (s: QualitySetting) => void; auto?: Tier }) {
  return (
    <div className="space-y-2">
      {auto && (
        <button onClick={() => onPick("auto")} aria-pressed={value === "auto"}
          className={`w-full flex items-center gap-3 rounded-2xl p-3 text-left border-2 ${value === "auto" ? "border-emerald-500 bg-emerald-50" : "border-slate-200 bg-white"}`}>
          <span className="text-2xl">🤖</span>
          <span className="flex-1 min-w-0"><span className="block font-black text-slate-900">Auto</span><span className="block text-xs text-slate-500">Picks for this phone and turns down if it struggles · now {levelName(auto)}</span></span>
        </button>
      )}
      {LEVELS.map((l) => (
        <button key={l.id} onClick={() => onPick(l.id)} aria-pressed={value === l.id}
          className={`w-full flex items-center gap-3 rounded-2xl p-3 text-left border-2 ${value === l.id ? "border-emerald-500 bg-emerald-50" : "border-slate-200 bg-white"}`}>
          <span className="text-2xl">{l.icon}</span>
          <span className="flex-1 min-w-0">
            <span className="block font-black text-slate-900">{l.name}{recommended === l.id && <span className="ml-2 rounded-full bg-emerald-500 text-white px-2 py-0.5 text-[10px] font-black align-middle">Best for your phone</span>}</span>
            <span className="block text-xs text-slate-500">{l.about}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

/** Asked once on each device, as soon as you're signed in: while signing up (before the 3D steps) or after logging
 *  in, if you've never picked here. It goes before the other popups, so nobody thinks the game is just eating their
 *  battery: they choose. */
export function GraphicsChoice() {
  const { citizen, session } = useCitizen();
  const path = usePathname();
  const who = citizen?.id ?? session?.userId;
  const [ask, setAsk] = useState(false);
  const [rec, setRec] = useState<Tier | null>(null);
  useEffect(() => {
    // Onboarding asks it as a step of its own (OnboardingFlow), before the 3D home loads.
    if (!who || path?.startsWith("/admin") || path?.startsWith("/onboarding")) return;
    const t = setTimeout(() => { if (!hasChosenQuality()) { setRec(recommendedTier()); setAsk(true); } }, 1500);
    return () => clearTimeout(t);
  }, [who, path]);
  const turn = usePopupTurn("graphics-choice", ask, POPUP.urgent);
  if (!turn || !ask) return null;
  const pick = (s: QualitySetting) => { gameAudio.playClickSound(); setQualitySetting(s); setAsk(false); };
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Choose your graphics">
        <div className="w-full sm:max-w-md rounded-t-[2rem] sm:rounded-[2rem] bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3">
          <div className="text-center">
            <p className="text-4xl">📱</p>
            <h2 className="text-xl font-black text-slate-900">Choose your graphics</h2>
            <p className="text-sm text-slate-500">You&apos;re on Medium for now. Pick what suits your phone: High looks sharpest, Low saves the most battery. Change it any time in the top menu or Settings.</p>
          </div>
          <Options value="balanced" recommended={rec} onPick={pick} />
          <button onClick={() => pick("auto")} className="w-full text-xs font-bold text-slate-400">Let the game decide (Auto)</button>
        </div>
      </div>
    </ModalPortal>
  );
}

/** The Settings row: what's in use, and the choice. */
export function GraphicsSetting() {
  const value = useQualitySetting();
  const tier = useTier();
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-3xl bg-slate-100/80 p-4">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-3 text-left">
        <span className="text-xl">📱</span>
        <span className="flex-1 font-bold">Graphics<span className="block text-xs font-semibold text-slate-500">Lower saves battery and keeps older phones smooth</span></span>
        <span className="text-xs font-black px-2.5 py-1 rounded-full bg-white text-slate-700">{value === "auto" ? `Auto · ${levelName(tier)}` : levelName(tier)}</span>
      </button>
      {open && <div className="mt-3"><Options value={value} recommended={null} auto={tier} onPick={(s) => { gameAudio.playClickSound(); setQualitySetting(s); }} /></div>}
    </div>
  );
}
