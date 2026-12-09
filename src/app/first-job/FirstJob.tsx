"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { updateCitizen, useCitizen } from "@/lib/citizenStore";
import { FIRST_JOBS, guestPay, guestShift, saveGuestShift, trackGuestStep, type FirstJob as JobId } from "@/lib/firstDay";
import { KarakRush } from "@/components/counter/KarakRush";
import { KitchenRush } from "@/components/counter/KitchenRush";
import { gameAudio } from "@/utils/gameAudio";
import { ModalPortal } from "@/components/ui/modal-portal";
import { FirstJobTrip, firstJobSpot } from "./FirstJobTrip";

/** Pick a first job, travel there (taxi or metro, FirstJobTrip) and walk in; signed in, it opens the real shift; not
 *  signed in, the shift is played here, then sign-up. */
export function FirstJob() {
  const router = useRouter();
  const { citizen, hydrated } = useCitizen();
  const [job, setJob] = useState<JobId | null>(null);
  const [trip, setTrip] = useState<JobId | null>(null);
  const [hired, setHired] = useState<{ stars: number; aed: number } | null>(null);
  const signedIn = hydrated && !!citizen?.id;
  // A guest who has already worked their shift goes straight to its card (one free shift, then the account).
  useEffect(() => {
    if (!hydrated || citizen?.id) return;
    const s = guestShift();
    if (!s) return;
    const t = setTimeout(() => setHired({ stars: s.stars, aed: s.aed }), 0);
    return () => clearTimeout(t);
  }, [hydrated, citizen?.id]);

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
      router.push(j.href);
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
            <h1 className="text-2xl font-black leading-tight">Get your first job</h1>
          </div>
        </header>
        <p className="text-sm text-slate-600">Pick where you&apos;ll work, then get there by taxi or metro. A shift takes about 2 minutes and you&apos;re paid by how well you serve.{signedIn ? "" : " Free, and no sign-up to start."}</p>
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
        {!signedIn && <p className="text-center text-xs text-slate-500">Already playing? <Link href="/?login=true" className="font-black text-emerald-700 underline">Log in</Link></p>}
      </div>

      {tripJob && <FirstJobTrip job={tripJob} look={citizen?.look} onArrived={arrived} onCancel={() => setTrip(null)} />}
      {job === "karak" && <KarakRush demo={{ day: 1 }} onResult={done} onClose={close} />}
      {(job === "kfc" || job === "mcd") && <KitchenRush kitchen={job} demo={{ level: 1 }} onResult={done} onClose={close} />}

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
