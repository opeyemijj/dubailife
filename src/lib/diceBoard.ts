// Dubai Dice Board's calls (supabase/migrations/20270225000000_dice_board.sql). With `demo` (the /dev page) the same
// rules run here in memory and nothing is saved or paid.

import { supabase } from "@/lib/supabase/client";
import { emitGems } from "@/lib/gems";
import ENG from "@/data/engagement/engagement.json";

export const DB = ENG.diceBoard;
export type Tile = (typeof DB.tiles)[number] & { coins?: number };
export interface DiceState {
  board: number; pos: number; coins: number; rolls: number; max: number; builds: Record<string, number>; laps: number; nextRollAt: string | null;
  costs: Array<number | null>; info: { name: string; landmarks: string[] }; income: number; stageAed: number; boardAed: number; balance: number;
}
export interface RollResult { d1: number; d2: number; to: number; tile: Tile; chance: number | null; delta: number; tileCoins: number; passGo: number; mult: number; perfect: boolean; state: DiceState }
export interface BuildResult { landmark: number; stage: number; cost: number; aed: number; boardDone: boolean; boardAed: number; finished: string; state: DiceState }

export function diceError(e: { message?: string } | null | undefined) {
  const m = e?.message ?? "";
  if (/no_rolls/.test(m)) return "Out of rolls.";
  if (/not_enough_coins/.test(m)) return "Not enough board coins.";
  if (/not_enough/.test(m)) return "Not enough money.";
  return "Something went wrong. Try again.";
}

// ---------------------------------------------------------------- the demo
const demo = { board: 1, pos: 0, coins: 0, rolls: DB.rolls.start, builds: {} as Record<string, number>, laps: 0, balance: 5_000_000 };
const income = (b: number) => 1 + DB.incomeStep * (b - 1);
const cost = (b: number, i: number, s: number) => Math.round(DB.costBase * (1 + DB.landmarkStep * i) * DB.stageX[s] * DB.costGrowth ** (b - 1));
const aedFor = (b: number, w: "stageAed" | "boardAed") => Math.round(DB[w] * (1 + DB.growth * (b - 1)));
const info = (b: number) => { const n = DB.boards.length, x = DB.boards[(b - 1) % n]; return { name: x.name + (b > n ? ` ${1 + Math.floor((b - 1) / n)}` : ""), landmarks: x.landmarks }; };
const demoView = (): DiceState => ({
  board: demo.board, pos: demo.pos, coins: demo.coins, rolls: demo.rolls, max: DB.rolls.max, builds: { ...demo.builds }, laps: demo.laps, nextRollAt: null,
  costs: [0, 1, 2, 3, 4].map((i) => ((demo.builds[i] ?? 0) >= 4 ? null : cost(demo.board, i, demo.builds[i] ?? 0))),
  info: info(demo.board), income: income(demo.board), stageAed: aedFor(demo.board, "stageAed"), boardAed: aedFor(demo.board, "boardAed"), balance: demo.balance,
});
/** Development only: set the demo's board coins (tests). */
export const diceDemo = demo;

export async function diceState(isDemo?: boolean): Promise<DiceState> {
  if (isDemo) return demoView();
  const { data, error } = await supabase().rpc("dice_state");
  if (error) throw error;
  return data as DiceState;
}

export async function diceRoll(mult: number, perfect: boolean, isDemo?: boolean): Promise<RollResult> {
  if (isDemo) {
    if (demo.rolls < mult) throw { message: "no_rolls" };
    const d1 = 1 + Math.floor(Math.random() * 6), d2 = 1 + Math.floor(Math.random() * 6), to = (demo.pos + d1 + d2) % 24, passed = to < demo.pos;
    const tile = DB.tiles[to] as Tile;
    const chance = tile.type === "chance" ? DB.chance[Math.floor(Math.random() * DB.chance.length)] : null;
    let v = (chance ?? tile.coins ?? 0) * income(demo.board) * mult;
    if (v > 0 && perfect) v *= 1 + DB.perfectBonusPct / 100;
    const go = passed && to !== 0 ? DB.passGo * income(demo.board) * mult : 0;
    const delta = Math.max(Math.round(v + go), -demo.coins);
    demo.pos = to; demo.coins += delta; demo.rolls -= mult; if (passed) demo.laps++;
    return { d1, d2, to, tile, chance, delta, tileCoins: Math.round(v), passGo: Math.round(go), mult, perfect, state: demoView() };
  }
  const { data, error } = await supabase().rpc("dice_roll", { p_mult: mult, p_perfect: perfect });
  if (error) throw error;
  return data as RollResult;
}

export async function diceBuild(landmark: number, isDemo?: boolean): Promise<BuildResult> {
  if (isDemo) {
    const st = demo.builds[landmark] ?? 0, b = demo.board, c = cost(b, landmark, st), name = info(b).name;
    if (st >= 4) throw { message: "built" };
    if (demo.coins < c) throw { message: "not_enough_coins" };
    demo.coins -= c; demo.builds[landmark] = st + 1;
    const aed = aedFor(b, "stageAed"); demo.balance += aed;
    const done = [0, 1, 2, 3, 4].every((i) => (demo.builds[i] ?? 0) >= 4);
    let bonus = 0;
    if (done) { bonus = aedFor(b, "boardAed"); demo.balance += bonus; demo.board++; demo.builds = {}; demo.pos = 0; }
    return { landmark, stage: st + 1, cost: c, aed, boardDone: done, boardAed: bonus, finished: name, state: demoView() };
  }
  const { data, error } = await supabase().rpc("dice_build", { p_landmark: landmark });
  if (error) throw error;
  emitGems();
  return data as BuildResult;
}

export async function diceBuyRolls(pack: string, isDemo?: boolean): Promise<DiceState> {
  if (isDemo) {
    const p = DB.packs.find((x) => x.id === pack)!;
    if (demo.balance < p.aed) throw { message: "not_enough_aed" };
    demo.balance -= p.aed; demo.rolls += p.rolls;
    return demoView();
  }
  const { data, error } = await supabase().rpc("dice_buy_rolls", { p_pack: pack });
  if (error) throw error;
  emitGems();
  return data as DiceState;
}
