"use client";

// The New Year live event page (/newyear): the 3D sky over your city, always going, with everyone's wish lanterns; the
// countdown to midnight Dubai time (the server's clock, so every phone counts down together); the whole city's Sky
// Meter and its rewards; your wish; the best shows; and the Sky Show game itself. Before the event opens you can
// practise (nothing is paid). At midnight the city's own show takes over the sky for everyone watching and the
// "I was there" live event (liveEvents → newYear.liveEvent) can be collected here.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useCitizen } from "@/lib/citizenStore";
import { useCurrentCity } from "@/lib/city/presence";
import { useMoney } from "@/lib/money";
import { emitGems, itemById } from "@/lib/gems";
import { claimLiveEvent, loadWhatsOn } from "@/lib/playloops";
import ENG from "@/data/engagement/engagement.json";
import { gameAudio } from "@/utils/gameAudio";
import { SkyCanvas, freshShow, multOf, statsOf, type Pop, type ShowLive, type ShowStats, type WishLantern } from "./SkyShow";

const NY = ENG.newYear;
const OPENS = Date.parse(NY.opens), CLOSES = Date.parse(NY.closes), MIDNIGHT = Date.parse(NY.midnight);
const LIVE = ENG.liveEvents.find((e) => e.id === NY.liveEvent);
const STYLE = { dubai: "dxb", "abu-dhabi": "auh", doha: "doh" } as const;

interface NyState {
  now: string; sky: number; online: number; claimed: number[]; played: boolean; best: number; paidLeft: number;
  wish: string | null; lanterns: WishLantern[]; top: Array<{ username: string; score: number; me: boolean }>;
}
interface Result { score: number; bursts: number; aed: number; paid: boolean; best: number; sky: number; practice: boolean; stats: ShowStats }

const DEMO_STATE = (): NyState => ({
  now: new Date().toISOString(), sky: 12840, online: 7, claimed: [0], played: true, best: 2380, paidLeft: 5, wish: "travel",
  lanterns: ["amira", "khalid", "sara", "omar", "lina", "yusuf", "noor", "zayed"].map((u, i) => ({ username: u, wish: NY.wishes[i % NY.wishes.length].id, me: i === 0 })),
  top: [{ username: "amira", score: 3120, me: false }, { username: "you", score: 2380, me: true }],
});

const clock = () => Date.now();
const demoOffset = (at?: "midnight" | "open") => (at === "midnight" ? MIDNIGHT - 12_000 - clock() : at === "open" ? OPENS + 86_400_000 - clock() : 0);

const span = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return d > 0 ? `${d}d ${p(h)}h ${p(m)}m` : `${p(h)}:${p(m)}:${p(x)}`;
};

export function NewYearLive({ demo }: { demo?: { city?: "dubai" | "abu-dhabi" | "doha"; at?: "midnight" | "open" } }) {
  const money = useMoney();
  const { citizen } = useCitizen();
  const { city: here } = useCurrentCity();
  const city = STYLE[demo?.city ?? here] ?? "dxb";
  const live = useRef<ShowLive>(freshShow("hub"));
  const [startOffset] = useState(() => demoOffset(demo?.at));
  const offset = useRef(startOffset);
  const [now, setNow] = useState(() => clock() + startOffset);
  const [st, setSt] = useState<NyState | null>(() => (demo ? DEMO_STATE() : null));
  const [liveClaim, setLiveClaim] = useState<{ claimed: boolean } | null>(null);
  const [phase, setPhase] = useState<"hub" | "play" | "done">("hub");
  const [sheet, setSheet] = useState(false);
  const [run, setRun] = useState<{ id: number; paid: boolean; practice: boolean } | null>(null);
  const [snap, setSnap] = useState<ShowStats & { t: number; combo: number }>({ score: 0, bursts: 0, perfects: 0, bestCombo: 0, misses: 0, t: 0, combo: 0 });
  const [pops, setPops] = useState<Pop[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const onPop = useRef<(p: Omit<Pop, "id">) => void>(() => {});
  const onBurst = useRef<(n: number) => void>(() => {});
  const popId = useRef(1);

  useEffect(() => {
    onPop.current = (p) => {
      const id = popId.current++;
      setPops((x) => [...x.slice(-6), { ...p, id }]);
      setTimeout(() => setPops((x) => x.filter((q) => q.id !== id)), 900);
    };
    onBurst.current = () => { try { navigator.vibrate?.(12); } catch { /* not every phone */ } };
  }, []);
  useEffect(() => { if (demo) (window as unknown as { __NY: unknown }).__NY = { live, setPhase }; }, [demo]);

  const load = useCallback(async () => {
    if (demo) return;
    const [{ data }, on] = await Promise.all([supabase().rpc("ny_state"), loadWhatsOn()]);
    if (data) { const d = data as NyState; offset.current = Date.parse(d.now) - Date.now(); setSt(d); }
    const ev = on.data?.live.find((e) => e.id === NY.liveEvent);
    setLiveClaim(ev ? { claimed: ev.claimed } : null);
  }, [demo]);
  useEffect(() => {
    if (!demo && !citizen?.id) return;
    const first = setTimeout(() => void load(), 0), every = setInterval(() => void load(), 20_000);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [citizen?.id, demo, load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() + offset.current), 250); return () => clearInterval(t); }, []);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);

  // Midnight: the city's own show over the skyline, for two minutes, for everyone here.
  const toMidnight = MIDNIGHT - now;
  const finale = toMidnight <= 0 && toMidnight > -120_000;
  const sheetOpen = sheet && !(toMidnight < 15_000 && toMidnight > -120_000);
  useEffect(() => { live.current.finale = finale; }, [finale]);

  const open = now >= OPENS && now < CLOSES;
  const start = async () => {
    setNote(null);
    let r = { id: 0, paid: false, practice: true };
    if (!demo && open) {
      const { data, error } = await supabase().rpc("ny_start");
      if (error || !data) { setNote({ ok: false, text: /event_over/.test(error?.message ?? "") ? "The Sky Show is over for this year." : "Couldn't start the show. Try again." }); return; }
      const d = data as { run: number; paid: boolean };
      r = { id: d.run, paid: d.paid, practice: false };
    } else if (demo && demo.at === "open") r = { id: 0, paid: true, practice: false };
    setRun(r);
    const f = live.current.finale;
    live.current = freshShow("play"); live.current.finale = f;
    setSnap({ score: 0, bursts: 0, perfects: 0, bestCombo: 0, misses: 0, t: 0, combo: 0 });
    setSheet(false);
    setPhase("play");
    gameAudio.playConfirmSound();
  };
  const finish = async () => {
    const s = live.current, stats = statsOf(s);
    let res: Result = { score: stats.score, bursts: stats.bursts, aed: 0, paid: !!run?.paid, best: Math.max(st?.best ?? 0, stats.score), sky: (st?.sky ?? 0) + stats.bursts, practice: !!run?.practice, stats };
    if (!demo && run && !run.practice) {
      const { data, error } = await supabase().rpc("ny_finish", { p_run: run.id, p_score: stats.score, p_bursts: stats.bursts });
      if (error) setNote({ ok: false, text: "Couldn't save that show." });
      else { const d = data as Omit<Result, "practice" | "stats">; res = { ...d, practice: false, stats }; emitGems(); void load(); }
    } else if (demo && run?.paid) res.aed = Math.min(NY.maxAedPerShow, stats.score * NY.aedPerPoint);
    setResult(res);
    if (res.aed > 0) gameAudio.playCoinSound();
    const f = live.current.finale;
    live.current = freshShow("hub"); live.current.finale = f;
    setPhase("done");
  };

  // The game's HUD, and the end of a show.
  useEffect(() => {
    if (phase !== "play") return;
    const t = setInterval(() => {
      const s = live.current;
      setSnap({ ...statsOf(s), t: s.t, combo: s.combo });
      if (s.over) { clearInterval(t); void finish(); }
    }, 100);
    return () => clearInterval(t);
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase !== "play") return;
    const down = (e: KeyboardEvent) => { if (e.code === "Space") { e.preventDefault(); live.current.space++; } };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, [phase]);

  const wish = async (id: string) => {
    if (demo) { setSt((x) => x && { ...x, wish: id, lanterns: [{ username: "you", wish: id, me: true }, ...x.lanterns.filter((l) => !l.me)] }); return; }
    const { error } = await supabase().rpc("ny_wish", { p_wish: id });
    if (error) setNote({ ok: false, text: "Couldn't send your lantern up." }); else { gameAudio.playConfirmSound(); setNote({ ok: true, text: "Your lantern is up in the sky 🏮" }); void load(); }
  };
  const claimTier = async (i: number) => {
    if (demo) return;
    const { data, error } = await supabase().rpc("ny_claim", { p_tier: i });
    if (error) setNote({ ok: false, text: /play_a_show/.test(error.message) ? "Play one show first, then collect." : "Couldn't collect that." });
    else { const d = data as { aed: number; item?: string }; gameAudio.playCoinSound(); setNote({ ok: true, text: `+${money(d.aed)}${d.item ? ` and the ${itemById(d.item)?.name}` : ""}` }); emitGems(); void load(); }
  };
  const claimMidnight = async () => {
    const r = await claimLiveEvent(NY.liveEvent);
    if (r.error) setNote({ ok: false, text: r.error }); else { gameAudio.playCoinSound(); setNote({ ok: true, text: `Happy New Year! +${money(r.data?.gems ?? 0)} and the ${itemById(r.data?.item ?? "")?.name ?? "badge"}` }); void load(); }
  };

  const left = Math.max(0, Math.ceil(NY.seconds - snap.t));
  const top = NY.tiers[NY.tiers.length - 1].bursts, sky = st?.sky ?? 0;
  return (
    <main className="fixed inset-0 z-[60] bg-[#070b1f] text-white select-none overflow-hidden">
      <SkyCanvas live={live} city={city} lanterns={st?.lanterns ?? []} onPop={onPop} onBurst={onBurst} />

      {/* Midnight: the countdown, then the greeting. */}
      {toMidnight > 0 && toMidnight <= 10_500 && <p className="pointer-events-none absolute z-[90] inset-x-0 top-[28%] text-center text-[9rem] leading-none font-black drop-shadow-[0_0_30px_rgba(251,191,36,0.8)] animate-pulse">{Math.ceil(toMidnight / 1000)}</p>}
      {finale && phase !== "play" && <div className="pointer-events-none absolute z-[90] inset-x-0 top-[18%] text-center"><p className="text-5xl font-black bg-gradient-to-r from-amber-300 via-pink-400 to-sky-300 bg-clip-text text-transparent drop-shadow-lg">Happy New Year!</p><p className="text-7xl font-black">2027</p></div>}

      {phase === "play" && (
        <>
          <div className="pointer-events-none absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 rounded-2xl bg-black/55 px-3 py-2">
            <div className="flex items-center justify-between text-sm font-black">
              <span className="tabular-nums">🎆 {snap.score.toLocaleString()}</span>
              <span className={`tabular-nums ${multOf(snap.combo) > 1 ? "text-amber-300" : "text-white/60"}`}>{snap.combo} in a row · ×{multOf(snap.combo)}</span>
              <span className={`tabular-nums ${left <= 10 ? "text-rose-300" : ""}`}>⏱ {left}s</span>
            </div>
            <p className="mt-0.5 text-[11px] font-bold text-white/70">{left <= 10 && snap.t > 1 ? "🔥 Finale! Tap them all!" : "Tap each rocket as it meets its ring"}{run?.practice ? " · practice" : run && !run.paid ? " · not paid (daily shows used)" : ""}</p>
          </div>
          {pops.map((p) => (
            <span key={p.id} className={`pointer-events-none absolute z-[85] -translate-x-1/2 -translate-y-full text-sm font-black whitespace-nowrap animate-[nyPop_0.9s_ease-out_forwards] ${p.tone === "perfect" ? "text-emerald-300 text-lg" : p.tone === "bonus" ? "text-amber-300 text-lg" : p.tone === "good" ? "text-white" : "text-slate-400"}`}
              style={{ left: p.x, top: p.y - 18 }}>{p.text}</span>
          ))}
        </>
      )}

      {phase !== "play" && (
        <>
          <header className="absolute z-[80] top-[max(0.6rem,env(safe-area-inset-top))] inset-x-3 flex items-start gap-2">
            <Link href={demo ? "#" : "/events"} className="w-10 h-10 shrink-0 rounded-full bg-black/50 flex items-center justify-center" aria-label="Back"><ArrowLeft className="w-4 h-4" /></Link>
            <div className="flex-1 rounded-2xl bg-black/45 px-3 py-1.5">
              <p className="text-sm font-black leading-tight">🎆 {NY.name}</p>
              <p className="text-[11px] font-bold text-white/70 tabular-nums">
                {now < OPENS ? `Opens in ${span(OPENS - now)} · practise now` : toMidnight > 0 ? `Midnight in ${span(toMidnight)}` : now < CLOSES ? "Happy 2027! The show runs till tonight" : "Over for this year"}
                {st && st.online > 0 ? ` · 🟢 ${st.online} watching` : ""}
              </p>
            </div>
          </header>

          <div className="absolute z-[80] inset-x-0 bottom-0 flex justify-center pointer-events-none">
            <div className="pointer-events-auto w-full sm:max-w-md rounded-t-[2rem] bg-gradient-to-b from-indigo-950/95 to-slate-950/95 border-t border-amber-400/30 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3 max-h-[70dvh] overflow-y-auto">
              <button onClick={() => setSheet((x) => !x)} className="w-full flex justify-center text-white/50" aria-label={sheetOpen ? "Watch the sky" : "Show the event"}>{sheetOpen ? <ChevronDown className="w-5 h-5" /> : <ChevronUp className="w-5 h-5" />}</button>
              {note && <p role="status" className={`rounded-2xl px-3 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}

              {liveClaim && !liveClaim.claimed && LIVE && (
                <button onClick={() => void claimMidnight()} className="w-full rounded-2xl bg-gradient-to-r from-rose-500 to-amber-500 p-3 font-black animate-pulse">🎆 I&apos;m here for midnight! Collect {money(LIVE.gems)} + the badge</button>
              )}

              {phase === "done" && result ? (
                <div className="space-y-2 text-center">
                  <p className="text-xs font-black uppercase tracking-widest text-amber-300">{result.practice ? "Practice show" : "Show over"}</p>
                  <p className="text-4xl font-black tabular-nums">{result.score.toLocaleString()}</p>
                  <p className="text-xs text-white/60">{result.stats.bursts} bursts · {result.stats.perfects} perfect · best run of {result.stats.bestCombo} · {result.stats.misses} missed</p>
                  {result.aed > 0 && <p className="text-xl font-black text-emerald-300">+{money(result.aed, true)}</p>}
                  {!result.practice && !result.paid && <p className="text-xs text-white/60">Today&apos;s paid shows are used up. This one still lit up the Sky Meter.</p>}
                  {result.practice && <p className="text-xs text-white/60">Practice isn&apos;t paid. The real show opens {new Date(OPENS).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.</p>}
                  {!result.practice && <p className="text-xs font-bold text-sky-300">Your {result.bursts} bursts went into the city&apos;s Sky Meter ✨{result.score >= result.best && result.score > 0 ? " · a new personal best!" : ""}</p>}
                  <div className="flex gap-2">
                    <button onClick={() => void start()} className="flex-1 h-12 rounded-2xl bg-gradient-to-r from-amber-400 to-pink-500 text-zinc-950 font-black">Play again ▶</button>
                    <button onClick={() => { setPhase("hub"); setResult(null); }} className="flex-1 h-12 rounded-2xl bg-white/10 font-black">Done</button>
                  </div>
                </div>
              ) : (
                <>
                  {now < CLOSES ? (
                    <button onClick={() => void start()} className="w-full h-14 rounded-2xl bg-gradient-to-r from-amber-400 via-pink-500 to-violet-500 text-lg font-black shadow-lg">
                      {open ? `Play the Sky Show ▶` : "Practise the Sky Show ▶"}
                      <span className="block text-[11px] font-bold opacity-80 -mt-0.5">{open ? (st ? (st.paidLeft > 0 ? `${st.paidLeft} paid show${st.paidLeft === 1 ? "" : "s"} left today · up to ${money(NY.maxAedPerShow)} each` : "Paid shows used today · still fills the Sky Meter") : " ") : "Not paid until it opens"}</span>
                    </button>
                  ) : <p className="text-center text-sm text-white/60">The Sky Show is over. See you next New Year!</p>}

                  {!sheetOpen && (
                    <button onClick={() => setSheet(true)} className="w-full flex items-center justify-between gap-2 rounded-2xl bg-white/[0.06] px-3 py-2 text-xs font-black">
                      <span className="text-sky-300 tabular-nums">✨ {sky.toLocaleString()} bursts{(() => { const n = NY.tiers.find((t) => sky < t.bursts); return n ? ` · next goal ${(n.bursts / 1000).toLocaleString()}k` : " · all goals reached"; })()}</span>
                      <span className="text-white/70">{st?.wish ? `🏮 ${NY.wishes.find((w) => w.id === st.wish)?.icon}` : "🏮 Send a wish"} · 🏆 More</span>
                    </button>
                  )}
                  {sheetOpen && (
                    <>
                      <section className="rounded-2xl bg-white/[0.06] p-3 space-y-2">
                        <div className="flex items-center justify-between"><h2 className="font-black">✨ The city&apos;s Sky Meter</h2><span className="text-xs font-black tabular-nums text-sky-300">{sky.toLocaleString()} bursts</span></div>
                        <div className="relative h-3 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-gradient-to-r from-sky-400 via-violet-400 to-amber-300" style={{ width: `${Math.min(100, (sky / top) * 100)}%` }} /></div>
                        <p className="text-[11px] text-white/60">Every firework anyone bursts fills it. When it passes a goal, everyone who played a show collects.</p>
                        <div className="grid grid-cols-4 gap-1.5">
                          {NY.tiers.map((t, i) => {
                            const reached = sky >= t.bursts, got = st?.claimed.includes(i);
                            return (
                              <button key={i} disabled={!reached || got || demo !== undefined} onClick={() => void claimTier(i)}
                                className={`rounded-xl p-1.5 text-center ${got ? "bg-emerald-500/20 text-emerald-300" : reached ? "bg-amber-400 text-zinc-950 animate-pulse" : "bg-white/5 text-white/60"}`}>
                                <p className="text-[10px] font-bold tabular-nums">{(t.bursts / 1000).toLocaleString()}k</p>
                                <p className="text-xs font-black">{money(t.aed)}</p>
                                <p className="text-[10px] font-black">{got ? "✓" : reached ? "Collect" : "item" in t ? "+ badge" : " "}</p>
                              </button>
                            );
                          })}
                        </div>
                      </section>

                      <section className="rounded-2xl bg-white/[0.06] p-3 space-y-2">
                        <h2 className="font-black">🏮 Send up a wish lantern</h2>
                        <p className="text-[11px] text-white/60">It floats over the lake with your name for everyone watching.{now < OPENS ? " Lanterns open with the event." : ""}</p>
                        <div className="grid grid-cols-4 gap-1.5">
                          {NY.wishes.map((w) => (
                            <button key={w.id} disabled={!open && !demo} onClick={() => void wish(w.id)}
                              className={`rounded-xl py-1.5 text-center disabled:opacity-40 ${st?.wish === w.id ? "bg-amber-400 text-zinc-950" : "bg-white/5"}`}>
                              <p className="text-xl">{w.icon}</p><p className="text-[10px] font-black leading-tight">{w.label}</p>
                            </button>
                          ))}
                        </div>
                      </section>

                      <section className="rounded-2xl bg-white/[0.06] p-3 space-y-1">
                        <div className="flex items-center justify-between"><h2 className="font-black">🏆 Best shows</h2>{st && st.best > 0 && <span className="text-xs font-black text-amber-300">Yours: {st.best.toLocaleString()}</span>}</div>
                        {!st?.top.length ? <p className="text-xs text-white/50">No shows yet. Be the first on the board!</p> : st.top.map((r, i) => (
                          <p key={i} className={`flex text-sm ${r.me ? "font-black text-amber-300" : ""}`}><span className="w-6 text-white/50">{i + 1}</span><span className="flex-1 truncate">@{r.username}</span><span className="tabular-nums">{r.score.toLocaleString()}</span></p>
                        ))}
                      </section>

                      <section className="rounded-2xl bg-white/[0.04] p-3 text-[11px] text-white/60 space-y-0.5">
                        <p>🎯 Tap a rocket as it meets its ring: Perfect {PT_TEXT}.</p>
                        <p>🔥 {ENG.newYear.points.comboStep} hits in a row raise your multiplier, up to ×{ENG.newYear.points.maxMult}. Gold rockets score ×{ENG.newYear.points.goldX}; tap the golden lantern for a bonus.</p>
                        <p>🕛 Be here at midnight Dubai time for the countdown, the city&apos;s big show and the {LIVE ? money(LIVE.gems) : ""} New Year reward.</p>
                      </section>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </main>
  );
}

const PT_TEXT = `${ENG.newYear.points.perfect} points, Good ${ENG.newYear.points.good}; too early fizzles, too late is a dud`;
