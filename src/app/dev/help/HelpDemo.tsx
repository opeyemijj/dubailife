"use client";

import { HELP_TOPICS, openHelp } from "@/lib/help";
import { InlineTip } from "@/components/guide/Tips";

export function HelpDemo() {
  return (
    <main className="min-h-dvh bg-slate-900 text-white p-4 space-y-3">
      <h1 className="text-xl font-black">Help topics</h1>
      <InlineTip app="cars" />
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => openHelp()} className="rounded-xl bg-white/10 p-2 text-sm font-black">All topics</button>
        {HELP_TOPICS.map((t) => <button key={t.id} onClick={() => openHelp(t.id)} className="rounded-xl bg-white/10 p-2 text-sm font-black">{t.icon} {t.title}</button>)}
      </div>
    </main>
  );
}
