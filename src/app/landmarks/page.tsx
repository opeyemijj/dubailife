"use client";

// Landmarks (engagement Phase 5, M-12): build each city's landmarks in 5 stages with game AED. Every stage pays Gems;
// finishing all of a city's landmarks earns its "Builder of …" title. Building never locks or unlocks a city.

import { useMoney } from "@/lib/money";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { itemById } from "@/lib/gems";
import { LANDMARKS, buildLandmark, loadLandmarks } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";

export default function LandmarksPage() {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const [done, setDone] = useState<Record<string, number> | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setDone((await loadLandmarks()).data ?? {}), []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);
  const stages = LANDMARKS.stages;
  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-sky-500/20 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">
        <header className="flex items-center gap-2">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <div className="flex-1"><h1 className="text-xl font-black leading-tight">Build the landmarks</h1><p className="text-[11px] text-white/50">5 stages each, paid with game AED. Every stage pays you back a reward.</p></div>
        </header>
        {note && <p role="status" className={`rounded-2xl px-4 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}
        {!done ? <p className="text-center text-white/50 py-16">Loading…</p> : LANDMARKS.cities.map((c) => {
          const all = c.landmarks.every((l) => (done[`${c.id}/${l.id}`] ?? 0) >= stages.length);
          return (
            <section key={c.id} className={`rounded-3xl p-4 space-y-3 ${all ? "bg-emerald-500/10 ring-1 ring-emerald-400/40" : "bg-white/[0.05]"}`}>
              <div className="flex items-center justify-between">
                <h2 className="font-black text-lg">{c.name}</h2>
                <span className="text-xs font-black text-amber-300">{all ? `🏅 ${itemById(c.title)?.name}` : `Finish all for “${itemById(c.title)?.name}”`}</span>
              </div>
              {c.landmarks.map((l) => {
                const st = done[`${c.id}/${l.id}`] ?? 0, next = stages[st];
                return (
                  <div key={l.id} className="flex items-center gap-3">
                    <span className="text-3xl">{l.icon}</span>
                    <div className="flex-1 min-w-0">
                      <p className="font-black text-sm">{l.name}</p>
                      <div className="flex gap-1 mt-1">{stages.map((_, k) => <span key={k} className={`h-2 flex-1 rounded-full ${k < st ? "bg-amber-400" : "bg-white/10"}`} />)}</div>
                    </div>
                    {next ? (
                      <button onClick={async () => {
                        const r = await buildLandmark(c.id, l.id);
                        if (r.error || !r.data) { setNote({ ok: false, text: r.error ?? "Couldn't build it." }); return; }
                        gameAudio.playCoinSound();
                        setNote({ ok: true, text: r.data.cityDone ? `You built all of ${c.name}! You're now “${itemById(c.title)?.name}” 🏅` : `Stage ${r.data.stage} built · +${money(r.data.gems)}` });
                        void load();
                      }} className="h-10 px-3 rounded-xl bg-amber-400 text-zinc-950 text-[11px] font-black leading-tight">
                        Stage {st + 1}<br />AED {next.aed.toLocaleString()}
                      </button>
                    ) : <span className="text-xs font-black text-emerald-300">Built ✓</span>}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      <BottomNav />
    </main>
  );
}
