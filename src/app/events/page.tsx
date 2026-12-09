"use client";

// Events (engagement Phase 4, M-10, M-11, F-8): what's on now. Live events on UAE dates (be there to collect a badge and
// game money), weekend tournaments (Saturday 09:00 to Sunday 09:00 Dubai time, in brackets of 50 players, AED prizes by rank)
// and flash boosts (double café rewards for 30 minutes).

import { useMoney } from "@/lib/money";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { itemById, timeLeft } from "@/lib/gems";
import { ENG } from "@/lib/gems";
import { homesOfTheWeek, claimLiveEvent, claimTournament, joinTournament, loadWhatsOn, tournamentView, type Tournament, type WhatsOn } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";
import { nextCityNight, startsIn } from "@/lib/cityNight";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export default function EventsPage() {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const [on, setOn] = useState<WhatsOn | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const say = (ok: boolean, text: string) => setNote({ ok, text });
  const load = useCallback(async () => setOn((await loadWhatsOn()).data), []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);

  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-rose-500/25 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">
        <header className="flex items-center gap-2">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <h1 className="text-xl font-black flex-1">Events</h1>
        </header>
        {note && <p role="status" className={`rounded-2xl px-4 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}
        {!on ? <p className="text-center text-white/50 py-16">Loading…</p> : (
          <>
            {now < Date.parse(ENG.newYear.closes) && (
              <Link href="/newyear" className="block rounded-3xl bg-gradient-to-br from-indigo-900 via-violet-800 to-pink-700 p-5 space-y-1 shadow-xl ring-1 ring-amber-300/40">
                <p className="text-xs font-black uppercase tracking-widest text-amber-300">{now < Date.parse(ENG.newYear.opens) ? `Opens ${new Date(ENG.newYear.opens).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · practise now` : "Live now"}</p>
                <h2 className="text-2xl font-black">🎆 {ENG.newYear.name}</h2>
                <p className="text-sm text-white/80">A 3D fireworks game over the city. Fill the Sky Meter with everyone, send up a wish lantern and be there for the midnight countdown.</p>
                <p className="text-sm font-black text-amber-300">Play ▶</p>
              </Link>
            )}
            {/* City Night (lib/cityNight): every night at 9pm, one venue where everyone meets. Always listed: tonight's, or tomorrow's. */}
            {(() => {
              const n = nextCityNight(now);
              const when = n.live ? `Live now · ends in ${timeLeft(new Date(n.endsAt).toISOString(), now)}`
                : new Date(n.startsAt).toDateString() === new Date(now).toDateString() ? `Tonight 9pm · ${startsIn(n, now)}` : "Tomorrow 9pm";
              return (
                <Link href={n.href} className="block rounded-3xl bg-gradient-to-br from-fuchsia-600 to-violet-800 p-5 space-y-1 shadow-xl">
                  <p className="text-xs font-black uppercase tracking-widest text-fuchsia-200">{n.live ? "● " : ""}City Night · {when}</p>
                  <h2 className="text-2xl font-black">{n.icon} {n.theme} at {n.name}</h2>
                  <p className="text-sm text-white/80">Every night at 9pm, everyone in Dubai meets at one venue for an hour. A new place each night of the week.</p>
                  <p className="text-sm font-black text-fuchsia-200">{n.live ? "Go now ▶" : "See the venue ▶"}</p>
                </Link>
              );
            })()}
            {on.live.map((e) => (
              <section key={e.id} className="rounded-3xl bg-gradient-to-br from-rose-500 to-amber-500 p-5 text-center space-y-2 shadow-xl">
                <p className="text-6xl animate-bounce">{e.fx}</p>
                <p className="text-xs font-black uppercase tracking-widest">Live now · ends in {timeLeft(e.ends, now)}</p>
                <h2 className="text-2xl font-black">{e.name}</h2>
                {e.claimed ? <p className="font-black">You were there ✓</p> : (
                  <button onClick={async () => { const r = await claimLiveEvent(e.id); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, `+${money(r.data?.gems ?? 0)}${r.data?.item ? ` and the ${itemById(r.data.item)?.name}` : ""}`); void load(); } }}
                    className="w-full h-12 rounded-2xl bg-white text-rose-700 font-black">I&apos;m here! Collect {money(e.gems)} + badge</button>
                )}
              </section>
            ))}

            {on.boosts.map((b) => <p key={b.id} className="rounded-2xl bg-amber-400 text-zinc-950 px-4 py-3 font-black">⚡ Flash boost on now: {b.label}! <Link href="/cafe" className="underline">Go to the café</Link></p>)}

            <section className="space-y-2">
              <h2 className="font-black text-lg">Tournaments</h2>
              {on.tournaments.length === 0 && <p className="text-sm text-white/50">No tournaments this week.</p>}
              {on.tournaments.map((t) => <TournamentCard key={t.id} t={t} now={now} say={say} reload={load} />)}
            </section>

            <HomesOfTheWeek />

            <section className="rounded-3xl bg-white/[0.05] p-4 space-y-1.5 text-sm">
              <h2 className="font-black">Coming up</h2>
              <p>🌃 City Night: every night at 9pm Dubai time, for an hour, at a new venue each weekday</p>
              {ENG.boosts.map((b) => <p key={b.id}>⚡ {b.label}: {b.days.map((d) => DAYS[d]).join(", ")} at {b.hourGst}:00 Dubai time, for {b.minutes} minutes</p>)}
              {ENG.liveEvents.filter((e) => Date.parse(e.starts) > now).map((e) => <p key={e.id}>{e.fx} {e.name}: {new Date(e.starts).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</p>)}
              {ENG.tournaments.filter((t) => Date.parse(t.starts) > now).slice(0, 3).map((t) => <p key={t.id}>🏆 {t.name}: {new Date(t.starts).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</p>)}
            </section>
          </>
        )}
      </div>
      <BottomNav />
    </main>
  );
}

function TournamentCard({ t, now, say, reload }: { t: Tournament & { joined: boolean; claimed: boolean }; now: number; say: (ok: boolean, t: string) => void; reload: () => void }) {
  const money = useMoney();
  const [rows, setRows] = useState<Array<{ id: string; username: string; score: number; me: boolean }> | null>(null);
  const running = now >= Date.parse(t.starts) && now < Date.parse(t.ends);
  const over = now >= Date.parse(t.ends);
  useEffect(() => { if (t.joined) void tournamentView(t.id).then((r) => setRows(r.data?.standings ?? [])); }, [t.id, t.joined]);
  return (
    <div className="rounded-3xl bg-white/[0.06] p-4 space-y-2">
      <div className="flex items-start gap-3">
        <span className="text-3xl">{t.metric === "cafe" ? "☕" : t.metric === "games" ? "🎮" : "✈️"}</span>
        <div className="flex-1">
          <p className="font-black">{t.name}</p>
          <p className="text-xs text-white/60">{t.goal}. Prizes: {t.prizes.slice(0, 3).map((x) => money(x)).join(" / ")} for the top 3 of each bracket of {t.bracket}, {money(t.prizes[3])} for 4th to 10th.</p>
          <p className="text-xs font-black text-amber-300 mt-0.5">{running ? `Ends in ${timeLeft(t.ends, now)}` : over ? "Finished" : `Starts in ${timeLeft(t.starts, now)}`}</p>
        </div>
      </div>
      {running && !t.joined && <button onClick={async () => { const r = await joinTournament(t.id); if (r.error) say(false, r.error); else { gameAudio.playConfirmSound(); reload(); } }} className="w-full h-11 rounded-2xl bg-amber-400 text-zinc-950 font-black">Join</button>}
      {over && t.joined && !t.claimed && <button onClick={async () => { const r = await claimTournament(t.id); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, `+${money(r.data ?? 0)}`); reload(); } }} className="w-full h-11 rounded-2xl bg-emerald-500 text-zinc-950 font-black">Collect your prize</button>}
      {rows && rows.length > 0 && (
        <ol className="space-y-1 max-h-60 overflow-y-auto">
          {rows.map((r, i) => <li key={r.id} className={`flex text-sm rounded-xl px-2 py-1 ${r.me ? "bg-amber-400/20 font-black" : ""}`}><span className="w-6 text-white/50">{i + 1}</span><span className="flex-1 truncate">@{r.username}</span><span className="tabular-nums">{r.score}</span></li>)}
        </ol>
      )}
    </div>
  );
}

function HomesOfTheWeek() {
  const [rows, setRows] = useState<Array<{ id: string; username: string; likes: number }> | null>(null);
  useEffect(() => { void homesOfTheWeek().then((r) => setRows(r.data ?? [])); }, []);
  if (!rows?.length) return null;
  return (
    <section className="rounded-3xl bg-white/[0.05] p-4 space-y-1.5">
      <h2 className="font-black">🏡 Homes of the week</h2>
      <p className="text-xs text-white/50">The most-liked homes this week. Like a home from its owner&apos;s profile.</p>
      {rows.map((r, i) => <Link key={r.id} href={`/u/${r.username}`} className="flex text-sm"><span className="w-6 font-black text-amber-300">{i + 1}</span><span className="flex-1">@{r.username}</span><span>❤️ {r.likes}</span></Link>)}
    </section>
  );
}
