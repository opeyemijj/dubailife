"use client";

// On the café board: the café race (GH-13: 5 players race to serve 10 orders in a day; the first three win Gems) and,
// while one is on, the café event track (GH-11: rewards for orders served during the event).

import { useMoney } from "@/lib/money";
import { useCallback, useEffect, useState } from "react";
import { itemById, timeLeft } from "@/lib/gems";
import { CAFE_RACE, claimCafeEvent, claimCafeRace, joinCafeRace, loadCafeEvent, loadCafeRace, type CafeEvent, type CafeRace } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";

export function CafeExtras({ say, ordersDone }: { say: (ok: boolean, t: string) => void; ordersDone: number }) {
  const money = useMoney();
  const [race, setRace] = useState<CafeRace | null | undefined>(undefined);
  const [ev, setEv] = useState<CafeEvent | null>(null);
  const [now, setNow] = useState(0);
  useEffect(() => { const t = setTimeout(() => setNow(new Date().getTime()), 0); return () => clearTimeout(t); }, []);
  useEffect(() => { const t = setInterval(() => setNow(new Date().getTime()), 30_000); return () => clearInterval(t); }, []);
  const load = useCallback(async () => {
    setRace((await loadCafeRace()).data);
    setEv((await loadCafeEvent()).data);
  }, []);
  // Refresh when an order is served (the race and the event both count orders).
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load, ordersDone]);
  const place = race?.mine.place;
  return (
    <div className="space-y-2">
      {ev && (
        <section className="rounded-2xl bg-gradient-to-r from-fuchsia-600/40 to-amber-500/30 p-3 space-y-2">
          <p className="font-black text-sm">{ev.icon} {ev.name} · {ev.orders} orders · ends in {timeLeft(ev.ends)}</p>
          <div className="grid grid-cols-4 gap-1.5">
            {ev.milestones.map((m, k) => {
              const got = ev.claimed.includes(k), ready = ev.orders >= m.orders;
              return (
                <button key={k} disabled={!ready || got} onClick={async () => { const r = await claimCafeEvent(ev.id, k); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, "Event reward collected 🎉"); void load(); } }}
                  className={`rounded-xl p-1.5 text-[10px] font-black text-center ${got ? "bg-emerald-500/30" : ready ? "bg-amber-400 text-zinc-950 animate-pulse" : "bg-black/20 text-white/60"}`}>
                  {m.orders} orders<br />{got ? "✓" : "gems" in m && m.gems ? `${money(m.gems)}` : itemById("item" in m ? m.item : "")?.name ?? "🎁"}
                </button>
              );
            })}
          </div>
        </section>
      )}
      <section className="rounded-2xl bg-white/[0.06] p-3 space-y-2">
        {race === undefined ? null : !race || Date.parse(race.endsAt) < now && !(place && !race.mine.claimed) ? (
          <div className="flex items-center gap-3">
            <p className="flex-1 text-sm"><b>🏁 Café race:</b> {CAFE_RACE.size} players race to serve {CAFE_RACE.target} orders within a day. Top 3 win {CAFE_RACE.prizes.map((x) => money(x)).join(" / ")}.</p>
            <button onClick={async () => { const r = await joinCafeRace(); if (r.error) say(false, r.error); else { gameAudio.playConfirmSound(); setRace(r.data); } }} className="h-10 px-4 rounded-full bg-amber-400 text-zinc-950 font-black text-sm">Race</button>
          </div>
        ) : (
          <>
            <p className="text-sm font-black">🏁 Café race · first to {race.target} orders · {Date.parse(race.endsAt) > now ? `ends in ${timeLeft(race.endsAt)}` : "finished"}</p>
            {race.racers.map((r) => (
              <div key={r.username} className={`flex items-center gap-2 text-xs ${r.me ? "font-black" : ""}`}>
                <span className="w-24 truncate">@{r.username}{r.place ? ` · #${r.place}` : ""}</span>
                <span className="flex-1 h-2 rounded-full bg-white/10 overflow-hidden"><span className={`block h-full rounded-full ${r.me ? "bg-amber-400" : "bg-sky-400"}`} style={{ width: `${Math.max(0, (r.orders / race.target) * 100)}%` }} /></span>
                <span className="tabular-nums w-8 text-right">{Math.max(0, r.orders)}</span>
              </div>
            ))}
            {race.racers.length < CAFE_RACE.size && <p className="text-[11px] text-white/50">Waiting for more racers to join…</p>}
            {place && !race.mine.claimed && place <= race.prizes.length && (
              <button onClick={async () => { const r = await claimCafeRace(); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, `+${money(r.data ?? 0)} for #${place}!`); void load(); } }}
                className="w-full h-10 rounded-xl bg-emerald-500 text-zinc-950 font-black text-sm">You came #{place}! Collect {money(race.prizes[place - 1])}</button>
            )}
          </>
        )}
      </section>
    </div>
  );
}
