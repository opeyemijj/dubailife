"use client";

// Build the Burj (engagement M-12, now a real game): every city's landmarks are built in 5 stages by playing the 3D
// tower-stacking game (src/components/tower3d/BuildTower.tsx). Each stage pays game AED; finishing all of a city's
// landmarks earns its "Builder of …" title; your best height goes on the landmark's leaderboard.

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { itemById } from "@/lib/gems";
import { useMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase/client";
import { LANDMARKS } from "@/lib/playloops";
import { BuildTower, type Landmark } from "@/components/tower3d/BuildTower";
import { gameAudio } from "@/utils/gameAudio";

type Progress = Record<string, { stage: number; best: number }>;
type TopRow = { username: string; best: number; me: boolean };

export default function LandmarksPage() {
  const { citizen } = useRequireCitizen();
  const money = useMoney();
  const [mine, setMine] = useState<Progress | null>(null);
  const [playing, setPlaying] = useState<Landmark | null>(null);
  const [top, setTop] = useState<{ key: string; rows: TopRow[] } | null>(null);
  const load = useCallback(async () => { const { data } = await supabase().rpc("my_landmarks"); setMine((data as Progress) ?? {}); }, []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  const stages = LANDMARKS.stages;
  const showTop = async (key: string) => { const { data } = await supabase().rpc("landmark_top", { p_key: key }); setTop({ key, rows: (data as TopRow[]) ?? [] }); };

  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-sky-500/25 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">
        <header className="flex items-center gap-2">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <div className="flex-1"><h1 className="text-xl font-black leading-tight">Build the landmarks</h1><p className="text-[11px] text-white/50">Stack floors with the crane. Every stage you build pays you.</p></div>
        </header>
        {!mine ? <p className="text-center text-white/50 py-16">Loading…</p> : LANDMARKS.cities.map((c) => {
          const all = c.landmarks.every((l) => (mine[`${c.id}/${l.id}`]?.stage ?? 0) >= stages.length);
          return (
            <section key={c.id} className={`rounded-3xl p-4 space-y-3 ${all ? "bg-emerald-500/10 ring-1 ring-emerald-400/40" : "bg-white/[0.05]"}`}>
              <div className="flex items-center justify-between">
                <h2 className="font-black text-lg">{c.name}</h2>
                <span className="text-xs font-black text-amber-300">{all ? `🏅 ${itemById(c.title)?.name}` : `Build them all: “${itemById(c.title)?.name}”`}</span>
              </div>
              {c.landmarks.map((l) => {
                const key = `${c.id}/${l.id}`, p = mine[key] ?? { stage: 0, best: 0 }, next = stages[p.stage];
                return (
                  <div key={l.id} className="space-y-1.5">
                    <div className="flex items-center gap-3">
                      <span className="text-3xl">{l.icon}</span>
                      <div className="flex-1 min-w-0">
                        <p className="font-black text-sm">{l.name}</p>
                        <div className="flex gap-1 mt-1">{stages.map((_, k) => <span key={k} className={`h-2 flex-1 rounded-full ${k < p.stage ? "bg-amber-400" : "bg-white/10"}`} />)}</div>
                        <p className="text-[11px] text-white/50 mt-0.5">{next ? `Next: ${next.floors} floors for ${money(next.gems)}` : "All built"} · best {p.best} · <button onClick={() => void showTop(key)} className="underline">top builders</button></p>
                      </div>
                      <button onClick={() => { gameAudio.playConfirmSound(); setPlaying({ city: c.id, cityName: c.name, id: l.id, name: l.name, icon: l.icon, look: l.look }); }}
                        className="h-11 px-4 rounded-xl bg-amber-400 text-zinc-950 text-sm font-black">{next ? "Build ▶" : "Play ▶"}</button>
                    </div>
                    {top?.key === key && (
                      <ol className="rounded-2xl bg-white/5 p-2 text-xs space-y-0.5">
                        {top.rows.length === 0 ? <li className="text-white/50">Nobody yet. Be the first!</li> : top.rows.map((r, i) => <li key={i} className={`flex ${r.me ? "font-black text-amber-300" : ""}`}><span className="w-6">{i + 1}</span><span className="flex-1">@{r.username}</span><span>{r.best} floors</span></li>)}
                      </ol>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
      {playing && mine && <BuildTower lm={playing} stage={mine[`${playing.city}/${playing.id}`]?.stage ?? 0} best={mine[`${playing.city}/${playing.id}`]?.best ?? 0} onClose={() => { setPlaying(null); void load(); }} />}
      <BottomNav />
    </main>
  );
}
