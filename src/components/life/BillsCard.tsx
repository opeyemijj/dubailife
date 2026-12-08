"use client";

// My bills on the wallet page (#bills): what each day of living here cost, what's owed, and what a day costs now.

import { useEffect, useState } from "react";
import { myBills, payDailyBills, type BillDay, type BillPart } from "@/lib/bills";
import { refreshCitizen } from "@/lib/citizenStore";
import { openHelp } from "@/lib/help";
import { formatAED } from "@/lib/commerce";
import { dailyBurn, useLifeLoop } from "@/lib/lifeLoop";

export function BillsCard({ me }: { me?: string }) {
  const [data, setData] = useState<{ days: BillDay[]; owed: number; next: { parts: BillPart[]; total: number } } | null>(null);
  const [busy, setBusy] = useState(false);
  // Home, commute and phone (the Blueprint, charged at 09:00 by life_sync) are part of a day's cost too: one number,
  // the same one onboarding showed (the retention review, 2026-12-08).
  const life = useLifeLoop();
  const home = life ? life.daily || dailyBurn(life.monthly) : 0;
  useEffect(() => {
    if (!me) return;
    let live = true;
    void myBills().then((d) => { if (live) setData(d); });
    return () => { live = false; };
  }, [me]);
  if (!data) return null;

  const payNow = async () => {
    setBusy(true);
    const r = await payDailyBills();
    if (r?.charged) void refreshCitizen();
    setData(await myBills());
    setBusy(false);
  };

  return (
    <section id="bills" className="rounded-3xl bg-white/[0.06] border border-white/10 p-4 space-y-3 scroll-mt-6">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-black text-white/80 flex-1">🧾 Bills: the cost of living</h2>
        <button onClick={() => openHelp("bills")} className="text-xs font-bold text-white/50 underline">How bills work</button>
      </div>
      {data.owed > 0 && (
        <div className="rounded-2xl bg-rose-500/15 border border-rose-400/30 p-3 flex items-center gap-3">
          <p className="flex-1 text-sm font-bold text-rose-200">You owe {formatAED(data.owed)}</p>
          <button disabled={busy} onClick={() => void payNow()} className="h-9 px-4 rounded-full bg-white text-slate-950 text-xs font-black disabled:opacity-50">Pay now</button>
        </div>
      )}
      <div>
        <p className="text-xs font-black uppercase tracking-widest text-white/40 mb-1">A day costs you {formatAED(data.next.total + home)}</p>
        <ul className="space-y-1">
          {home > 0 && <li className="flex items-center gap-2 text-sm"><span>🏠</span><span className="flex-1 truncate text-white/70">Home, commute &amp; phone</span><span className="font-bold">{formatAED(home)}</span></li>}
          {data.next.parts.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm"><span>{p.icon}</span><span className="flex-1 truncate text-white/70">{p.label}</span><span className="font-bold">{formatAED(p.amount)}</span></li>
          ))}
        </ul>
      </div>
      {data.days.length > 0 && (
        <div>
          <p className="text-xs font-black uppercase tracking-widest text-white/40 mb-1">Last two weeks</p>
          <ul className="space-y-1">
            {data.days.map((d) => (
              <li key={d.day} className="flex items-center gap-2 text-sm">
                <span className="flex-1 text-white/70">{new Date(d.day + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</span>
                <span className="font-bold">{formatAED(d.total)}</span>
                {d.paid < d.total && <span className="text-xs font-bold text-rose-300">owes {formatAED(d.total - d.paid)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
