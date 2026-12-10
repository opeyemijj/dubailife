"use client";

// Everything around a level in a puzzle game (Traffic Jam, Gold Souk Match): the level map, the start sheet (what it
// costs, what it pays, boosters), "keep going?" when you run out, out of lives, and the money at the end. The game
// itself only plays the level: it's given the run and reports back when you're stuck, win or quit.

import { guestPay, noteShiftDone } from "@/lib/firstDay";
import { useCallback, useEffect, useState } from "react";
import { useMoney } from "@/lib/money";
import { LG, boostersOf, continuePrice, errorText, lgContinue, lgFinish, lgRefill, lgStart, lgState, type LevelState, type PuzzleGame, type RunResult, type RunStart } from "@/lib/levelGames";
import { BoosterPicker, ContinueOffer, GetAed, LevelMap, LivesPill, MoneyLines, OutOfLives, type Tone } from "@/components/levelgames/LevelUI";
import { gameAudio } from "@/utils/gameAudio";
import { useCitizen } from "@/lib/citizenStore";
import { clearShift, loadShift } from "@/components/counter/engine";

export interface PlayProps {
  run: RunStart;
  /** Continues bought on this level (each adds levelGames.continues.moves moves, and 15 seconds on a timed level). */
  continues: number;
  /** True while a sheet is over the level (stop the clock). */
  paused: boolean;
  stuck: (mistakes: number) => void;
  won: (stars: number, mistakes: number) => void;
  quit: (mistakes: number) => void;
  /** Where a game that can be paused and continued later keeps the level in play (localStorage). */
  saveKey: string;
  /** Back to the level map, keeping the level to continue later. */
  leave: () => void;
}
/** What a game saves to be continued: the run, and the continues bought on it. */
export interface SavedRun { run: RunStart; continues: number }

export function LevelShell({ game, title, icon, tone, areas, areaEvery = 20, describe, rules, Play, demo, onClose, onResult }: {
  game: PuzzleGame; title: string; icon: string; tone: Tone; areas: string[]; areaEvery?: number;
  /** A line or two about a level (how big, how many moves, timed). */
  describe: (level: number) => string;
  /** How to play, shown on the start sheet. */
  rules: string[];
  Play: React.ComponentType<PlayProps>;
  demo?: { level: number };
  onClose: () => void;
  /** A level has ended (the guest's first shift uses it): AED paid and stars. */
  onResult?: (r: { aed: number; stars: number; won: boolean }) => void;
}) {
  const money = useMoney();
  const g = LG.games[game];
  const [state, setState] = useState<LevelState | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [run, setRun] = useState<RunStart | null>(null);
  const [continues, setContinues] = useState(0);
  const [stuckAt, setStuckAt] = useState<number | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { citizen } = useCitizen();
  const saveKey = `dl-shift:${game}:${demo ? "demo" : citizen?.id ?? "me"}`;
  const [resume, setResume] = useState<{ run: RunStart; continues: number; left: number } | null>(null);

  const load = useCallback(async () => {
    try { setState(await lgState(game, demo)); } catch { setError("Couldn't load your levels. Try again."); }
    // A level left mid-way (paused, then closed): offered to continue.
    const sv = loadShift<SavedRun>(saveKey);
    setResume(sv ? { ...sv.extra, left: Math.max(0, Math.ceil(sv.live.len - sv.live.t)) } : null);
  }, [game, demo, saveKey]);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const start = async (level: number) => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      const r = await lgStart(game, level, picked, !!demo);
      clearShift(saveKey); setResume(null);
      setRun(r); setContinues(0); setStuckAt(null); setResult(null); setPick(null); setPicked([]);
      gameAudio.playConfirmSound();
    } catch (e) { setError(errorText(e as { message?: string })); void load(); }
    setBusy(false);
  };
  const finish = async (won: boolean, stars: number, mistakes: number) => {
    if (!run) return;
    setBusy(true);
    try {
      const r = await lgFinish(game, run.run, won, stars, mistakes, !!demo);
      clearShift(saveKey);
      setResult(r); setStuckAt(null);
      // A shift at a food job counts as work (lib/firstDay): the first one unlocks the rest of day 1.
      if (game === "kfc" || game === "mcd") noteShiftDone();
      onResult?.({ aed: Number(r.reward ?? 0), stars: won ? stars : 0, won });
      if (won) { gameAudio.sfx("win"); if (r.reward) gameAudio.playCoinSound(); } else gameAudio.sfx("lose");
    } catch (e) { setError(errorText(e as { message?: string })); }
    setBusy(false);
    void load();
  };
  const keepGoing = async () => {
    if (!run || busy) return;
    setBusy(true); setError(null);
    try { await lgContinue(game, run.run, !!demo); setContinues((n) => n + 1); setStuckAt(null); gameAudio.playConfirmSound(); }
    catch (e) { setError(errorText(e as { message?: string })); }
    setBusy(false);
    void load();
  };

  const balance = state?.balance ?? 0;
  const cost = (level: number) => (state && state.paidToday < state.dailyPaid ? g.entry.base + g.entry.perLevel * level : 0)
    + picked.reduce((a, id) => a + ((state?.boosters[id] ?? 0) > 0 ? 0 : boostersOf(game).find((b) => b.id === id)?.aed ?? 0), 0);
  const playing = run && !result;
  const nextPrice = continuePrice(continues);

  return (
    <main className="fixed inset-0 z-[70] bg-slate-950 text-white select-none touch-none">
      {run && <Play key={run.run} run={run} continues={continues} paused={stuckAt !== null || !!result || busy}
        stuck={(m) => { if (nextPrice === null || demo) void finish(false, 0, m); else setStuckAt(m); }}
        won={(st, m) => void finish(true, st, m)} quit={(m) => void finish(false, 0, m)}
        saveKey={saveKey} leave={() => { setRun(null); setStuckAt(null); void load(); }} />}

      {/* The level map */}
      {!run && (
        <div className={`absolute inset-0 overflow-y-auto bg-gradient-to-b ${tone.panel} p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-8`}>
          <div className="mx-auto max-w-md space-y-3">
            <div className="flex items-center justify-between">
              <button onClick={onClose} className="rounded-full bg-black/30 px-3 py-1.5 text-xs font-black">← Back</button>
              {state && <LivesPill lives={state.lives} max={state.max} nextAt={state.nextAt} />}
              {state && !demo && <span className="rounded-full bg-black/30 px-2.5 py-1 text-xs font-black">💳 {money(state.balance)}</span>}
            </div>
            <div className="text-center"><p className="text-5xl">{icon}</p><h1 className="text-3xl font-black">{title}</h1>
              {state && <p className="text-sm text-white/70">Level {state.level} · {Object.values(state.stars).reduce((a, b) => a + b, 0)} ⭐ · a 🎁 chest every {LG.chest.every} levels</p>}</div>
            {!state ? <p className="text-center text-white/60 py-10">{error ?? "Loading…"}</p> : state.lives <= 0 ? (
              <div className="rounded-3xl bg-black/30 p-4"><OutOfLives game={game} nextAt={state.nextAt} balance={balance} tone={tone} onBack={onClose}
                onRefill={async () => { try { await lgRefill(game, !!demo); gameAudio.playConfirmSound(); void load(); } catch (e) { setError(errorText(e as { message?: string })); } }} /></div>
            ) : (
              <>
                {resume && (
                  <button onClick={() => { setRun(resume.run); setContinues(resume.continues); setStuckAt(null); setResult(null); setResume(null); gameAudio.playConfirmSound(); }}
                    className="w-full rounded-2xl bg-emerald-400 text-emerald-950 p-3 text-left shadow-xl">
                    <span className="block text-lg font-black">▶ Continue your shift</span>
                    <span className="block text-xs font-bold">Level {resume.run.level} · {Math.floor(resume.left / 60)}:{String(resume.left % 60).padStart(2, "0")} left · kept for 24 hours</span>
                  </button>
                )}
                <LevelMap state={state} tone={tone} areas={areas} areaEvery={areaEvery} onPick={(n) => { gameAudio.playClickSound(); setPick(n); }} />
                <button onClick={() => setPick(state.level)} className={`w-full h-14 rounded-2xl ${tone.accent} ${tone.accentText} text-lg font-black shadow-xl`}>Play level {state.level} ▶</button>
                {state.paidToday >= state.dailyPaid && <p className="text-center text-xs text-white/60">You&apos;ve played today&apos;s {state.dailyPaid} paid levels: the rest today are free practice.</p>}
              </>
            )}
          </div>
        </div>
      )}

      {/* The start sheet */}
      {!run && pick !== null && state && (
        <Sheet tone={tone} onClose={() => setPick(null)}>
          <h2 className="text-center text-2xl font-black">Level {pick}</h2>
          <p className="text-center text-sm text-white/70">{describe(pick)}</p>
          <ul className="text-xs text-white/70 space-y-1 rounded-2xl bg-black/20 p-3">{rules.map((r) => <li key={r}>{r}</li>)}</ul>
          {/* A guest's first shift (demo, owner 2026-12-11): just the game, nothing to buy. */}
          {demo ? (
            <p className="rounded-2xl bg-black/25 p-3 text-center text-sm text-white/80">💰 You&apos;re paid by how well you do: aim for ⭐⭐⭐.</p>
          ) : state.paidToday < state.dailyPaid ? (
            <div className="rounded-2xl bg-black/25 p-3 text-xs space-y-1">
              <p className="font-black text-sm">💰 The money</p>
              <p className="text-white/75">Entry <b className="text-white">{money(g.entry.base + g.entry.perLevel * pick)}</b> · win up to <b className="text-emerald-300">{money(Math.round((g.reward.base + g.reward.perLevel * pick) * g.starsX[2] * (pick < state.level ? g.replayX : 1)))}</b> with ⭐⭐⭐</p>
              <p className="text-white/75">Every mistake costs <b className="text-rose-300">{money(g.mistake.base + g.mistake.perLevel * pick)}</b>. Lose the level and you lose the entry and a ❤️.</p>
              {pick < state.level && <p className="text-amber-200">A level you&apos;ve beaten pays {Math.round(g.replayX * 100)}%.</p>}
            </div>
          ) : <p className="text-center text-xs text-white/60">Practice: no entry, no pay. Losing still costs a ❤️.</p>}
          {!demo && <>
            <p className="text-sm font-black">Boosters</p>
            <BoosterPicker game={game} owned={state.boosters} picked={picked} balance={balance - cost(pick)}
              onToggle={(id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />
          </>}
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button disabled={busy || balance < cost(pick)} onClick={() => void start(pick)} className={`w-full h-14 rounded-2xl ${tone.accent} ${tone.accentText} text-lg font-black disabled:opacity-40`}>
            Play ▶{cost(pick) && !demo ? ` · ${money(cost(pick))}` : ""}
          </button>
          {!demo && <GetAed need={cost(pick)} balance={balance} />}
        </Sheet>
      )}

      {/* Out of moves or time */}
      {playing && stuckAt !== null && nextPrice !== null && (
        <Sheet tone={tone}>
          <ContinueOffer what={`➕ ${LG.continues.moves} more moves`} price={nextPrice} balance={balance} busy={busy} tone={tone}
            losing={run.paid ? `a ❤️ life and your ${money(run.stake)} entry` : "a ❤️ life"} onContinue={() => void keepGoing()} onGiveUp={() => void finish(false, 0, stuckAt)} />
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
        </Sheet>
      )}

      {/* The result */}
      {run && result && (
        <Sheet tone={tone}>
          <p className="text-center text-5xl">{result.won ? "⭐".repeat(result.stars) : "💥"}</p>
          <h2 className="text-center text-2xl font-black">{result.won ? (result.stars === 3 ? "Perfect!" : "Level cleared!") : "Level failed"}</h2>
          {/* A guest: the pay that waits for their account (the same as on the "You're hired!" card next). */}
          {demo ? (
            <p className="rounded-2xl bg-emerald-500/20 text-emerald-100 text-center p-3 text-lg font-black">💰 Your pay: {money(guestPay({ stars: result.won ? result.stars : 0, aed: Number(result.reward ?? 0) }))}</p>
          ) : result.paid ? (
            <MoneyLines net={result.net} lines={[{ label: "Reward", aed: result.reward }, { label: "Mistakes", aed: -result.fines }, { label: "Entry", aed: -result.stake }]} />
          ) : <p className="text-center text-xs text-white/60">Practice: nothing paid or charged.</p>}
          {result.chest && <p className="rounded-2xl bg-fuchsia-500/25 text-fuchsia-100 text-center p-2 text-sm font-black">🎁 Chest for level {result.chest.level}: {money(result.chest.aed)} and one of each booster!</p>}
          {!result.won && <p className="text-center text-sm font-black text-rose-300">💔 You lost a life · {result.lives}/{result.max} left</p>}
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button disabled={busy} onClick={() => { const n = result.won && result.nextLevel ? result.level + 1 : result.level; setRun(null); setResult(null); setPick(n); }}
            className={`w-full h-14 rounded-2xl ${tone.accent} ${tone.accentText} text-lg font-black`}>{result.won && result.nextLevel ? `Level ${result.level + 1} ▶` : "Try again ▶"}</button>
          <button onClick={() => { setRun(null); setResult(null); }} className="w-full text-sm font-bold text-white/60">Level map</button>
        </Sheet>
      )}
    </main>
  );
}

function Sheet({ children, tone, onClose }: { children: React.ReactNode; tone: Tone; onClose?: () => void }) {
  return (
    <div className="absolute inset-0 z-[100] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className={`w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-[2rem] bg-gradient-to-b ${tone.panel} border border-white/15 p-5 space-y-3 shadow-2xl`}>{children}</div>
    </div>
  );
}
