"use client";

// In custody after an arrest: a holding cell over every page until the time is up, a lawyer takes the case
// (they get you out on bail) or you pay bail yourself. The case itself goes on in the Dubai Police app.

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useCitizen } from "@/lib/citizenStore";
import { payBail, useServices } from "@/lib/cityServices";
import { openPhone } from "@/components/layout/PhoneOverlay";
import { ModalPortal } from "@/components/ui/modal-portal";
import CARS from "@/data/cars/cars.json";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { useGarage } from "@/lib/cars";
import { helpTopic, openHelp } from "@/lib/help";

export function Custody() {
  const { citizen } = useCitizen();
  const s = useServices(citizen?.id);
  const pathname = usePathname();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The clock only runs while there's an open case with time in a cell (the countdown); otherwise nothing ticks.
  const jailed = !!s?.cases.some((c) => c.status === "open" && c.jailUntil);
  useEffect(() => {
    if (!jailed) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [jailed]);

  const held = s?.cases.find((c) => c.status === "open" && c.jailUntil && Date.parse(c.jailUntil) > now);
  // Only while you're held: is one of your cars in the impound?
  const { garage } = useGarage(held ? citizen?.id : null);
  const impounded = !!garage?.owned.some((o) => o.impoundedUntil && Date.parse(o.impoundedUntil) > now);
  // The phone stays usable (to call a lawyer); the page under it is the cell.
  // One popup at a time, in order (lib/popups): it shows when it's its turn.
  const popupTurn = usePopupTurn("custody", !(!held || pathname.startsWith("/phone")), POPUP.urgent);
  if (!held || pathname.startsWith("/phone")) return null;
  if (!popupTurn) return null;
  const left = Date.parse(held.jailUntil!) - now;
  const h = Math.floor(left / 3_600_000), m = Math.floor((left % 3_600_000) / 60_000), sec = Math.floor((left % 60_000) / 1000);

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[160] bg-slate-900 text-white flex items-center justify-center p-6">
        {/* the bars */}
        <div className="absolute inset-0 flex justify-evenly pointer-events-none opacity-60" aria-hidden>
          {Array.from({ length: 9 }, (_, i) => <div key={i} className="w-3 h-full bg-gradient-to-r from-slate-500 via-slate-300 to-slate-600 shadow-[4px_0_12px_rgba(0,0,0,0.6)]" />)}
        </div>
        <div className="relative max-w-sm w-full bg-slate-950/90 rounded-[28px] p-6 text-center space-y-4 shadow-2xl border border-white/10">
          <div className="text-5xl">🔒</div>
          <h2 className="text-2xl font-black">You&apos;re in custody</h2>
          <p className="text-slate-300">{held.reason}. Dubai Police are holding you until a lawyer gets you out, you pay bail, or the time is up.</p>
          <p className="text-5xl font-black tabular-nums">{h}:{String(m).padStart(2, "0")}:{String(sec).padStart(2, "0")}</p>
          {/* What happens now, step by step (src/data/guide/help.json → custody). */}
          <ol className="text-left space-y-1.5 rounded-2xl bg-white/5 p-3">
            {(helpTopic("custody")?.steps ?? []).slice(0, 4).map((st, i) => (
              <li key={i} className="flex gap-2 text-sm text-slate-200"><span className="w-5 h-5 shrink-0 rounded-full bg-emerald-600 text-[11px] font-black flex items-center justify-center mt-0.5">{i + 1}</span><span>{st.text}</span></li>
            ))}
          </ol>
          {impounded && <p className="rounded-2xl bg-amber-500/15 text-amber-200 text-sm p-3 text-left">🚔 Your car is in the police impound. Once you&apos;re out: phone → My Car → Release it now (AED {CARS.driving.releaseFee.toLocaleString()}), or wait {CARS.driving.impoundDays} days.</p>}
          {error && <p className="text-sm text-rose-300 font-semibold">{error}</p>}
          <button onClick={() => openPhone("court")} className="w-full h-14 rounded-full bg-emerald-600 font-black text-lg">⚖️ Call a lawyer</button>
          <button disabled={busy || (citizen?.balance ?? 0) < CARS.fakeLicence.bail} onClick={async () => { setBusy(true); const r = await payBail(held.id); setBusy(false); if (r.error) setError(r.error); }}
            className="w-full h-12 rounded-full bg-white/10 font-semibold disabled:opacity-40">Pay bail · AED {CARS.fakeLicence.bail.toLocaleString()}</button>
          <button onClick={() => openHelp("custody")} className="text-sm font-bold text-amber-300">❓ What happens now?</button>
        </div>
      </div>
    </ModalPortal>
  );
}
