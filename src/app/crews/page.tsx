"use client";

// Crews (engagement Phase 4, SO-2, SO-3, M-9): groups of up to 30 with a badge and a chat. Every week crews are ranked by
// their members' points (crew wars: the top 3 crews' members collect Gems after the week), and build a landmark together
// with energy (milestone rewards for everyone in the crew).

import { useMoney } from "@/lib/money";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Send } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { presetFor, rosterThumb } from "@/components/avatar/roster";
import { timeLeft } from "@/lib/gems";
import {
  CREWS, createCrew, crewBuildGive, crewClaim, crewSay, findCrews, joinCrew, kickMember, leaveCrew, loadMyCrew, setCrewOpen,
  type CrewRow, type MyCrew,
} from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";

export default function CrewsPage() {
  const { citizen } = useRequireCitizen();
  const [crew, setCrew] = useState<MyCrew | null | undefined>(undefined);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const say = (ok: boolean, text: string) => setNote({ ok, text });
  const load = useCallback(async () => { const r = await loadMyCrew(); setCrew(r.error ? null : r.data); }, []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  // The chat and the scores move while you're here.
  useEffect(() => { if (!crew) return; const t = setInterval(() => void load(), 15_000); return () => clearInterval(t); }, [crew, load]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);

  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-indigo-500/25 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">
        <header className="flex items-center gap-2">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <h1 className="text-xl font-black flex-1">Crews</h1>
        </header>
        {note && <p role="status" className={`rounded-2xl px-4 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}
        {crew === undefined ? <p className="text-center text-white/50 py-16">Loading…</p>
          : crew ? <CrewView crew={crew} me={citizen?.id ?? ""} say={say} reload={load} />
          : <NoCrew say={say} reload={load} />}
      </div>
      <BottomNav />
    </main>
  );
}

function NoCrew({ say, reload }: { say: (ok: boolean, t: string) => void; reload: () => void }) {
  const money = useMoney();
  const [list, setList] = useState<CrewRow[] | null>(null);
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [badge, setBadge] = useState(CREWS.badges[0]);
  const [making, setMaking] = useState(false);
  useEffect(() => { const t = setTimeout(() => void findCrews(q).then((r) => setList(r.data ?? [])), 300); return () => clearTimeout(t); }, [q]);
  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-gradient-to-br from-indigo-500 to-violet-700 p-4">
        <p className="font-black text-lg">Play together, win together</p>
        <p className="text-sm text-white/85">Crews of up to {CREWS.maxMembers}: a crew chat, a weekly build you finish together, and weekly crew wars. The top 3 crews&apos; members win {CREWS.warPrizes.map((x) => money(x)).join(", ")}.</p>
      </section>
      <section className="space-y-2">
        <h2 className="font-black">Join a crew</h2>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search crews" className="w-full h-11 rounded-2xl bg-white/10 px-4 text-sm outline-none" />
        {!list ? <p className="text-xs text-white/40">Loading…</p> : !list.length ? <p className="text-xs text-white/40">No crews yet. Start the first one!</p> : list.map((c) => (
          <div key={c.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3">
            <span className="text-3xl">{c.badge}</span>
            <span className="flex-1 min-w-0"><span className="block font-black truncate">{c.name}</span><span className="text-xs text-white/50">{c.members}/{CREWS.maxMembers} members · {c.points.toLocaleString()} pts this week{c.rank ? ` · #${c.rank}` : ""}</span></span>
            <button disabled={!c.open || c.members >= CREWS.maxMembers} onClick={async () => { const r = await joinCrew(c.id); if (r.error) say(false, r.error); else { gameAudio.playConfirmSound(); reload(); } }}
              className="h-9 px-4 rounded-full bg-indigo-500 font-black text-xs disabled:opacity-40">{c.open ? "Join" : "Closed"}</button>
          </div>
        ))}
      </section>
      <section className="rounded-3xl bg-white/[0.05] p-4 space-y-2">
        <h2 className="font-black">Start your own · AED {CREWS.createAed.toLocaleString()}</h2>
        <input value={name} onChange={(e) => setName(e.target.value.slice(0, CREWS.nameMax))} placeholder="Crew name" className="w-full h-11 rounded-2xl bg-white text-zinc-900 px-4 text-sm outline-none" />
        <div className="flex flex-wrap gap-1.5">
          {CREWS.badges.map((b) => <button key={b} onClick={() => setBadge(b)} aria-pressed={badge === b} className={`w-10 h-10 rounded-xl text-xl ${badge === b ? "bg-indigo-500 ring-2 ring-white" : "bg-white/10"}`}>{b}</button>)}
        </div>
        <button disabled={making || name.trim().length < 3} onClick={async () => { setMaking(true); const r = await createCrew(name, badge); setMaking(false); if (r.error) say(false, r.error); else { gameAudio.playConfirmSound(); reload(); } }}
          className="w-full h-12 rounded-2xl bg-white text-zinc-950 font-black disabled:opacity-40">Start {badge} {name.trim() || "your crew"}</button>
      </section>
    </div>
  );
}

function CrewView({ crew, me, say, reload }: { crew: MyCrew; me: string; say: (ok: boolean, t: string) => void; reload: () => void }) {
  const money = useMoney();
  const [msg, setMsg] = useState("");
  const top = crew.build.milestones.at(-1)?.energy ?? 1;
  const claim = async (what: string) => { const r = await crewClaim(what); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, `+${money(r.data ?? 0)}`); reload(); } };
  const lastPrize = crew.lastWar && crew.lastWar.rank <= CREWS.warPrizes.length ? CREWS.warPrizes[crew.lastWar.rank - 1] : null;
  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-gradient-to-br from-indigo-500 to-violet-700 p-4 flex items-center gap-3">
        <span className="text-5xl">{crew.badge}</span>
        <div className="flex-1 min-w-0">
          <p className="font-black text-xl truncate">{crew.name}</p>
          <p className="text-xs text-white/80">{crew.members.length}/{CREWS.maxMembers} members · week ends in {timeLeft(crew.endsAt)}</p>
          {crew.war && <p className="text-sm font-black mt-0.5">Crew wars: #{crew.war.rank} of {crew.war.crews} · {crew.war.points.toLocaleString()} pts</p>}
        </div>
      </section>

      {lastPrize && !crew.lastWar!.claimed && (
        <button onClick={() => void claim("war")} className="w-full rounded-2xl bg-amber-400 text-zinc-950 p-3 font-black animate-pulse">Last week your crew finished #{crew.lastWar!.rank}! Collect {money(lastPrize)}</button>
      )}

      <section className="rounded-3xl bg-white/[0.06] p-4 space-y-2">
        <div className="flex items-center justify-between"><p className="font-black">🏗️ This week&apos;s build: {crew.build.name}</p><span className="text-xs font-black text-sky-300">{crew.build.energy} ⚡</span></div>
        <div className="h-3 rounded-full bg-white/10 overflow-hidden"><div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-indigo-400" style={{ width: `${Math.min(100, (crew.build.energy / top) * 100)}%` }} /></div>
        <div className="grid grid-cols-4 gap-1.5">
          {crew.build.milestones.map((m, k) => {
            const reached = crew.build.energy >= m.energy, got = crew.build.claimed.includes(`build:${k}`);
            return (
              <button key={k} disabled={!reached || got} onClick={() => void claim(`build:${k}`)}
                className={`rounded-xl p-1.5 text-center text-[10px] font-black ${got ? "bg-emerald-500/20 text-emerald-300" : reached ? "bg-amber-400 text-zinc-950 animate-pulse" : "bg-white/5 text-white/40"}`}>
                {m.energy} ⚡<br />{got ? "✓" : `+${money(m.gems)}`}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[5, 10, 25].map((n) => (
            <button key={n} onClick={async () => { const r = await crewBuildGive(n); if (r.error) say(false, r.error); else { gameAudio.playClickSound(); reload(); } }}
              className="h-10 rounded-xl bg-sky-500/20 text-sky-200 text-xs font-black">Give {n} ⚡</button>
          ))}
        </div>
        <p className="text-[11px] text-white/40">Energy comes from the <Link href="/cafe" className="underline">café</Link>: it refills over time, and friends can send you some.</p>
      </section>

      <section className="rounded-3xl bg-white/[0.06] p-4">
        <p className="font-black mb-2">Members this week</p>
        <ol className="space-y-1.5">
          {crew.members.map((m, i) => (
            <li key={m.id} className="flex items-center gap-2">
              <span className="w-5 text-xs font-black text-white/50">{i + 1}</span>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={rosterThumb(presetFor(m.look ?? { gender: "woman" }))} alt="" className="w-8 h-8 rounded-full object-cover object-top bg-slate-700" />
              <Link href={`/u/${m.username}`} className="flex-1 text-sm font-bold truncate">@{m.username}{m.role === "owner" ? " 👑" : ""}</Link>
              <span className="text-xs font-black tabular-nums text-white/70">{m.points} pts</span>
              {crew.mine && m.id !== me && <button onClick={async () => { if (!window.confirm(`Remove @${m.username} from the crew?`)) return; const r = await kickMember(m.id); if (r.error) say(false, r.error); else reload(); }} className="text-[10px] text-rose-300 font-bold">Remove</button>}
            </li>
          ))}
        </ol>
      </section>

      <section className="rounded-3xl bg-white/[0.06] p-4 space-y-2">
        <p className="font-black">Crew chat</p>
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {crew.chat.length === 0 && <p className="text-xs text-white/40">Say hello to your crew.</p>}
          {crew.chat.map((c) => <p key={c.id} className="text-sm"><b className="text-indigo-300">@{c.username}</b> {c.body}</p>)}
        </div>
        <form onSubmit={async (e) => { e.preventDefault(); if (!msg.trim()) return; const r = await crewSay(msg); if (r.error) say(false, r.error); else { setMsg(""); reload(); } }} className="flex gap-2">
          <input value={msg} onChange={(e) => setMsg(e.target.value.slice(0, CREWS.chatMax))} placeholder="Message your crew" className="flex-1 h-10 rounded-full bg-white text-zinc-900 px-4 text-sm outline-none" />
          <button className="w-10 h-10 rounded-full bg-indigo-500 flex items-center justify-center" aria-label="Send"><Send className="w-4 h-4" /></button>
        </form>
      </section>

      <div className="flex gap-2">
        {crew.mine && <button onClick={async () => { const r = await setCrewOpen(!crew.open); if (r.error) say(false, r.error); else reload(); }} className="flex-1 h-11 rounded-2xl bg-white/10 text-sm font-black">{crew.open ? "Close to new members" : "Open to new members"}</button>}
        <button onClick={async () => { if (!window.confirm("Leave your crew?")) return; const r = await leaveCrew(); if (r.error) say(false, r.error); else reload(); }} className="flex-1 h-11 rounded-2xl bg-rose-500/15 text-rose-300 text-sm font-black">Leave crew</button>
      </div>
    </div>
  );
}
