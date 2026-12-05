"use client";

// Today's bills: the first time you play each day the server charges the cost of living (lib/bills), and this shows
// what it came to, part by part, in its turn among the day's popups. Anything owed is paid as soon as there's money
// (checked again every hour), and "I can't pay my bills" help comes up when you owe.

import { useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { useCitizen, refreshCitizen } from "@/lib/citizenStore";
import { payDailyBills, type PaidToday } from "@/lib/bills";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { queueHelp } from "@/lib/help";
import { useMoney } from "@/lib/money";

export function DailyBills() {
  const { citizen } = useCitizen();
  const me = citizen?.id;
  const money = useMoney();
  const [shown, setShown] = useState<PaidToday | null>(null);

  useEffect(() => {
    if (!me) return;
    let live = true;
    const check = async () => {
      const r = await payDailyBills();
      if (!live || !r) return;
      if (r.charged) void refreshCitizen();
      if (r.owed > 0) queueHelp("bills");
      // Once a day on this device: the day's bill, when it's new.
      const key = `dl-bills:${me}:${r.day}`;
      let seen = false;
      try { seen = !!localStorage.getItem(key); localStorage.setItem(key, "1"); } catch { /* storage blocked */ }
      if (r.fresh && r.total > 0 && !seen) setShown(r);
    };
    const first = setTimeout(() => void check(), 4000);
    const every = setInterval(() => void check(), 60 * 60 * 1000);
    return () => { live = false; clearTimeout(first); clearInterval(every); };
  }, [me]);

  const turn = usePopupTurn("daily-bills", !!shown, POPUP.daily);
  useEffect(() => {
    if (!turn) return;
    const t = setTimeout(() => setShown(null), 12000);
    return () => clearTimeout(t);
  }, [turn]);
  if (!shown || !turn) return null;

  return (
    <div role="status" className="fixed left-1/2 -translate-x-1/2 bottom-[max(6rem,calc(env(safe-area-inset-bottom)+6rem))] z-[160] w-[min(92vw,380px)] rounded-3xl bg-slate-950/95 text-white border border-white/10 shadow-2xl p-4 space-y-2.5">
      <div className="flex items-center gap-2">
        <span className="text-2xl">🧾</span>
        <p className="flex-1 font-black">Today&apos;s bills: {money(shown.total, true)}</p>
        <button onClick={() => setShown(null)} aria-label="Close" className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
      </div>
      <ul className="space-y-1">
        {shown.parts.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-sm"><span>{p.icon}</span><span className="flex-1 truncate text-white/80">{p.label}</span><span className="font-bold">{money(p.amount, true)}</span></li>
        ))}
      </ul>
      {shown.owed > 0
        ? <p className="text-xs font-bold text-rose-300">You couldn&apos;t pay it all: {money(shown.owed, true)} is owed and will be paid as soon as you have the money.</p>
        : <p className="text-xs text-white/50">Dubai life isn&apos;t cheap: a bigger home, more cars and more children cost more each day.</p>}
      <Link href="/wallet#bills" onClick={() => setShown(null)} className="block text-center h-10 leading-10 rounded-full bg-white text-slate-950 text-sm font-black">See my bills</Link>
    </div>
  );
}
