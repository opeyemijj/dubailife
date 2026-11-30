// Levels for the games: lives, boosters, continues, chests and each level's money (supabase/migrations/
// 20270224000000_level_games.sql). Puzzle games (Traffic Jam, Gold Souk Match) go through lgStart / lgFinish; Karak Rush
// has its own shift calls but the same lives and boosters. With `demo` (the /dev pages) everything runs here in memory,
// with the server's rules, and nothing is saved or paid.

import { supabase } from "@/lib/supabase/client";
import { emitGems } from "@/lib/gems";
import ENG from "@/data/engagement/engagement.json";

export const LG = ENG.levelGames;
export type PuzzleGame = keyof typeof LG.games;
export type LevelGame = PuzzleGame | "karak";
export interface Booster { id: string; name: string; icon: string; about: string; aed: number; seconds?: number }

export interface LevelState {
  level: number; stars: Record<string, number>; boosters: Record<string, number>; chests: number;
  balance: number; paidToday: number; dailyPaid: number; lives: number; max: number; nextAt: string | null;
}
export interface RunStart { run: number; level: number; paid: boolean; stake: number; boosters: string[]; reward: number; mistake: number; replay: boolean }
export interface RunResult {
  won: boolean; stars: number; reward: number; fines: number; taken: number; stake: number; paid: boolean; net: number;
  level: number; nextLevel: boolean; chest: { aed: number; level: number; boosters: string[] } | null; balance: number;
  lives: number; max: number; nextAt: string | null;
}

export const boostersOf = (game: LevelGame): Booster[] => (game === "karak" ? ENG.karakRush.boosters : LG.games[game].boosters) as Booster[];
export const amount = (p: { base: number; perLevel: number }, level: number) => p.base + p.perLevel * Math.max(1, level);
export const continuePrice = (n: number): number | null => LG.continues.aed[n] ?? null;

export function errorText(e: { message?: string } | null | undefined): string {
  const m = e?.message ?? "";
  if (/not_enough/.test(m)) return "Not enough money.";
  if (/no_lives/.test(m)) return "You're out of lives.";
  if (/too_short/.test(m)) return "That was too quick to count.";
  if (/no_more_continues/.test(m)) return "No more continues on this level.";
  return "Something went wrong. Try again.";
}

// ---------------------------------------------------------------- the demo (dev pages): the server's rules, in memory

const demoState: Record<string, LevelState & { open: (RunStart & { at: number; game: PuzzleGame; continues: number }) | null }> = {};
const demoOf = (game: LevelGame, level = 1) => (demoState[game] ??= {
  level, stars: {}, boosters: {}, chests: 0, balance: 5_000_000, paidToday: 0, dailyPaid: game === "karak" ? ENG.karakRush.dailyPaidShifts : LG.games[game].dailyPaid,
  lives: LG.lives.max, max: LG.lives.max, nextAt: null, open: null,
});
const loseLife = (s: LevelState) => { if (s.lives >= s.max) s.nextAt = new Date(Date.now() + LG.lives.regenMinutes * 60_000).toISOString(); s.lives = Math.max(0, s.lives - 1); };
const fail = (m: string) => { throw { message: m }; };
function demoBoosters(s: LevelState, game: LevelGame, ids: string[]) {
  const used: string[] = [];
  for (const id of new Set(ids)) {
    const b = boostersOf(game).find((x) => x.id === id);
    if (!b) continue;
    if ((s.boosters[id] ?? 0) > 0) s.boosters[id]--; else { if (s.balance < b.aed) fail("not_enough_aed"); s.balance -= b.aed; }
    used.push(id);
  }
  return used;
}
function demoChest(s: LevelState, game: LevelGame, beaten: number) {
  if (beaten < LG.chest.every || beaten % LG.chest.every || s.chests >= beaten / LG.chest.every) return null;
  s.chests = beaten / LG.chest.every; s.balance += LG.chest.aed;
  for (const b of boostersOf(game)) s.boosters[b.id] = (s.boosters[b.id] ?? 0) + 1;
  return { aed: LG.chest.aed, level: beaten, boosters: boostersOf(game).map((b) => b.id) };
}
/** Development only: the demo's state for a game (to set the level or the money in tests). */
export const lgDemo = (game: LevelGame, level?: number) => demoOf(game, level);
export const lgDemoBoosters = demoBoosters;
export const lgDemoLoseLife = loseLife;
export const lgDemoChest = demoChest;

// ---------------------------------------------------------------- calls

export async function lgState(game: LevelGame, demo?: { level: number }): Promise<LevelState> {
  if (demo) { const s = demoOf(game, demo.level); const { open: _o, ...rest } = s; void _o; return { ...rest, stars: { ...s.stars }, boosters: { ...s.boosters } }; }
  const { data, error } = await supabase().rpc("lg_state", { p_game: game });
  if (error) throw error;
  return data as LevelState;
}

export async function lgRefill(game: LevelGame, demo?: boolean) {
  if (demo) { const s = demoOf(game); if (s.balance < LG.lives.refillAed) fail("not_enough_aed"); s.balance -= LG.lives.refillAed; s.lives = s.max; s.nextAt = null; return; }
  const { error } = await supabase().rpc("lg_refill", { p_game: game });
  if (error) throw error;
  emitGems();
}

export async function lgStart(game: PuzzleGame, level: number, boosters: string[], demo?: boolean): Promise<RunStart> {
  if (demo) {
    const s = demoOf(game), g = LG.games[game];
    if (s.open) { loseLife(s); s.open = null; }
    if (s.lives <= 0) fail("no_lives");
    const lvl = Math.max(1, Math.min(level, s.level)), paid = s.paidToday < s.dailyPaid;
    const stake = paid ? amount(g.entry, lvl) : 0;
    if (s.balance < stake) fail("not_enough_aed");
    const before = s.balance; s.balance -= stake;
    let used: string[];
    try { used = demoBoosters(s, game, boosters); } catch (e) { s.balance = before; throw e; }
    if (paid) s.paidToday++;
    const r: RunStart = { run: Date.now(), level: lvl, paid, stake, boosters: used, reward: amount(g.reward, lvl), mistake: amount(g.mistake, lvl), replay: lvl < s.level };
    s.open = { ...r, at: Date.now(), game, continues: 0 };
    return r;
  }
  const { data, error } = await supabase().rpc("lg_start", { p_game: game, p_level: level, p_boosters: boosters });
  if (error) throw error;
  emitGems();
  return data as RunStart;
}

export async function lgContinue(game: PuzzleGame, run: number, demo?: boolean): Promise<{ continues: number; moves: number; paid: number; next: number | null }> {
  if (demo) {
    const s = demoOf(game), o = s.open;
    if (!o) fail("no_run");
    const price = continuePrice(o!.continues);
    if (price === null) fail("no_more_continues");
    if (s.balance < price!) fail("not_enough_aed");
    s.balance -= price!; o!.continues++;
    return { continues: o!.continues, moves: LG.continues.moves, paid: price!, next: continuePrice(o!.continues) };
  }
  const { data, error } = await supabase().rpc("lg_continue", { p_run: run });
  if (error) throw error;
  emitGems();
  return data as { continues: number; moves: number; paid: number; next: number | null };
}

export async function lgFinish(game: PuzzleGame, run: number, won: boolean, stars: number, mistakes: number, demo?: boolean): Promise<RunResult> {
  if (demo) {
    const s = demoOf(game), o = s.open, g = LG.games[game];
    if (!o) fail("no_run");
    s.open = null;
    const rew = amount(g.reward, o!.level);
    const fine = o!.paid && !o!.boosters.some((b) => b === "insurance" || b === "rollcage") ? Math.min(rew, amount(g.mistake, o!.level) * Math.max(0, mistakes)) : 0;
    let pay = 0, st = 0, nxt = false, chest = null;
    if (won) {
      st = Math.min(3, Math.max(1, stars));
      if (o!.paid) pay = Math.round(rew * g.starsX[st - 1] * (o!.level < s.level ? g.replayX : 1));
      s.stars[o!.level] = Math.max(st, s.stars[o!.level] ?? 0);
      nxt = o!.level === s.level;
      if (nxt) { s.level++; chest = demoChest(s, game, o!.level); }
    } else loseLife(s);
    let taken = 0;
    if (pay - fine > 0) s.balance += pay - fine; else { taken = Math.min(fine - pay, Math.max(0, s.balance)); s.balance -= taken; }
    return { won, stars: st, reward: pay, fines: fine, taken, stake: o!.stake, paid: o!.paid, net: Math.max(pay - fine, 0) - taken - o!.stake,
      level: o!.level, nextLevel: nxt, chest, balance: s.balance, lives: s.lives, max: s.max, nextAt: s.nextAt };
  }
  const { data, error } = await supabase().rpc("lg_finish", { p_run: run, p_won: won, p_stars: stars, p_mistakes: mistakes });
  if (error) throw error;
  emitGems();
  return data as RunResult;
}
