// Gold Souk Match's board and rules (the 3D game is src/components/match3d/SoukMatch.tsx). Swap two neighbouring
// pieces to line up three or more of a kind. Four in a line makes a rocket (clears its row or column), an L or T makes
// a bomb (clears around it), five makes a colour bomb (swap it with any piece to clear every one of that kind). Spice
// crates don't match: a match next to one cracks it (some take two). Sand under pieces is cleared by matching on it.
// Each level (made from its number) has goals (collect pieces, break crates, clear sand) and a number of moves.

export const KINDS = 6;
export const COLS = 8, ROWS = 9;
export type Special = "row" | "col" | "bomb" | "color" | null;
/** A piece: kind 0..KINDS-1, or -2 for a crate (hp 1–2). */
export interface Piece { id: number; k: number; sp: Special; hp?: number }
export type Board = Array<Array<Piece | null>>; // [y][x], y = 0 at the top
export type GoalKind = number | "crate" | "sand";
export interface Goal { kind: GoalKind; need: number }
export interface MatchLevel { level: number; kinds: number; moves: number; goals: Goal[]; sand: boolean[][]; crates: Array<[number, number, number]>; seed: number; area: string }

export const MATCH_AREAS = ["Gold Souk", "Spice Souk", "Perfume Souk", "Textile Souk", "Souk Madinat", "Al Seef", "Global Village", "Souq Waqif", "Iranian Souq", "Dragon Mart"];

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function matchLevel(level: number): MatchLevel {
  const n = Math.max(1, Math.floor(level)), r = rng(n * 7919 + 3);
  const kinds = n < 4 ? 5 : 6;
  const moves = Math.max(18, 25 - Math.floor(n / 12));
  const sand: boolean[][] = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const crates: Array<[number, number, number]> = [];
  const goals: Goal[] = [];
  const style = n < 3 ? 0 : n % 4; // 0 collect, 1 sand, 2 crates, 3 mixed
  if (n >= 6 && (style === 1 || style === 3)) {
    const rows = Math.min(5, 2 + Math.floor(n / 20));
    for (let y = ROWS - rows; y < ROWS; y++) for (let x = 0; x < COLS; x++) if (r() < 0.75) sand[y][x] = true;
    goals.push({ kind: "sand", need: sand.flat().filter(Boolean).length });
  }
  if (n >= 10 && (style === 2 || style === 3)) {
    const count = Math.min(14, 4 + Math.floor(n / 8));
    for (let i = 0; i < count * 3 && crates.length < count; i++) {
      const x = Math.floor(r() * COLS), y = 2 + Math.floor(r() * (ROWS - 2));
      if (!crates.some(([cx, cy]) => cx === x && cy === y)) crates.push([x, y, n >= 25 && r() < 0.4 ? 2 : 1]);
    }
    goals.push({ kind: "crate", need: crates.length });
  }
  // At most two goals until level 30, three after; collect goals get bigger slowly.
  const most = n < 4 ? 1 : n < 40 ? 2 : 3;
  const collect = Math.max(goals.length ? 0 : 1, most - goals.length);
  const picked = new Set<number>();
  for (let i = 0; i < collect; i++) {
    let k = Math.floor(r() * kinds); while (picked.has(k)) k = (k + 1) % kinds;
    picked.add(k);
    const base = 10 + Math.min(26, n * 0.45) + r() * 4;
    goals.push({ kind: k, need: Math.round(base * (most === 3 ? 0.55 : most === 2 ? 0.75 : 1)) });
  }
  return { level: n, kinds, moves, goals, sand, crates, seed: n * 104729 + 11, area: MATCH_AREAS[Math.floor((n - 1) / 20) % MATCH_AREAS.length] };
}

// ---------------------------------------------------------------- the game

export interface Cell { id: number; x: number; y: number; k: number; sp: Special; hp?: number }
export interface Step { cleared: Array<{ x: number; y: number; p: Piece }>; made: Array<{ x: number; y: number; p: Piece }>; fell: boolean; sandCleared: Array<[number, number]>; cracked: Array<[number, number]>; after: Cell[] }

export class MatchGame {
  b: Board; sand: boolean[][]; kinds: number; next: () => number; idc = 1;
  collected: Record<string, number> = {};
  constructor(L: MatchLevel, bombs = 0) {
    this.kinds = L.kinds; this.next = rng(L.seed); this.sand = L.sand.map((r) => [...r]);
    this.b = Array.from({ length: ROWS }, () => Array<Piece | null>(COLS).fill(null));
    for (const [x, y, hp] of L.crates) this.b[y][x] = { id: this.idc++, k: -2, sp: null, hp };
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (this.b[y][x]) continue;
      let k: number;
      do k = Math.floor(this.next() * this.kinds); while ((x >= 2 && this.kindAt(x - 1, y) === k && this.kindAt(x - 2, y) === k) || (y >= 2 && this.kindAt(x, y - 1) === k && this.kindAt(x, y - 2) === k));
      this.b[y][x] = { id: this.idc++, k, sp: null };
    }
    for (let i = 0; i < bombs; i++) { const x = 1 + Math.floor(this.next() * (COLS - 2)), y = 1 + Math.floor(this.next() * (ROWS - 2)); const p = this.b[y][x]; if (p && p.k >= 0) p.sp = "color"; }
    if (!this.hasMove()) this.shuffle();
  }
  kindAt(x: number, y: number) { const p = this.b[y]?.[x]; return p && p.k >= 0 ? p.k : -9; }
  inside = (x: number, y: number) => x >= 0 && y >= 0 && x < COLS && y < ROWS;

  /** Runs of three or more: the cells, and what special each run makes. */
  private runs(): Array<{ cells: Array<[number, number]>; dir: "h" | "v" }> {
    const out: Array<{ cells: Array<[number, number]>; dir: "h" | "v" }> = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS;) {
      const k = this.kindAt(x, y); let e = x + 1;
      while (k >= 0 && this.kindAt(e, y) === k) e++;
      if (k >= 0 && e - x >= 3) out.push({ cells: Array.from({ length: e - x }, (_, i) => [x + i, y]), dir: "h" });
      x = e;
    }
    for (let x = 0; x < COLS; x++) for (let y = 0; y < ROWS;) {
      const k = this.kindAt(x, y); let e = y + 1;
      while (k >= 0 && this.kindAt(x, e) === k) e++;
      if (k >= 0 && e - y >= 3) out.push({ cells: Array.from({ length: e - y }, (_, i) => [x, y + i]), dir: "v" });
      y = e;
    }
    return out;
  }

  /** Would swapping these make a match (or is one a colour bomb)? */
  wouldMatch(ax: number, ay: number, bx: number, by: number): boolean {
    const a = this.b[ay][ax], c = this.b[by][bx];
    if (!a || !c || a.k < 0 || c.k < 0) return false;
    if (a.sp === "color" || c.sp === "color") return true;
    if (a.sp && c.sp) return true;
    this.b[ay][ax] = c; this.b[by][bx] = a;
    const ok = this.runs().length > 0;
    this.b[ay][ax] = a; this.b[by][bx] = c;
    return ok;
  }
  hasMove(): [number, number, number, number] | null {
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
      if (x + 1 < COLS && this.wouldMatch(x, y, x + 1, y)) return [x, y, x + 1, y];
      if (y + 1 < ROWS && this.wouldMatch(x, y, x, y + 1)) return [x, y, x, y + 1];
    }
    return null;
  }
  shuffle() {
    for (let t = 0; t < 50; t++) {
      const cells: Piece[] = [];
      for (const row of this.b) for (const p of row) if (p && p.k >= 0) cells.push(p);
      for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(this.next() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
      let i = 0;
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const p = this.b[y][x]; if (p && p.k >= 0) this.b[y][x] = cells[i++]; }
      if (!this.runs().length && this.hasMove()) return;
    }
  }

  /** Swap two neighbours. False (and nothing changes) if it makes no match: a wasted swap. */
  swap(ax: number, ay: number, bx: number, by: number): { ok: boolean; steps: Step[] } {
    if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1 || !this.wouldMatch(ax, ay, bx, by)) return { ok: false, steps: [] };
    const a = this.b[ay][ax]!, c = this.b[by][bx]!;
    this.b[ay][ax] = c; this.b[by][bx] = a;
    const steps: Step[] = [];
    // Colour bombs and two specials go off straight away.
    const forced: Array<[number, number]> = [];
    if (a.sp === "color" || c.sp === "color") {
      const bomb = a.sp === "color" ? a : c, other = bomb === a ? c : a, [bx2, by2] = bomb === a ? [bx, by] : [ax, ay];
      forced.push([bx2, by2]);
      for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) {
        const p = this.b[y][x];
        if (p && p.k >= 0 && (other.sp === "color" || p.k === other.k)) { if (other.sp && other.sp !== "color" && p !== other) p.sp = other.sp; forced.push([x, y]); }
      }
      bomb.sp = null;
    } else if (a.sp && c.sp) { forced.push([ax, ay], [bx, by]); }
    steps.push(this.clearStep(forced.length ? forced : null, [bx, by]));
    for (let i = 0; i < 40; i++) { const s = this.clearStep(null, null); if (!s.cleared.length) break; steps.push(s); }
    if (!this.hasMove()) this.shuffle();
    return { ok: true, steps };
  }

  /** One round: clear matches (or the given cells), set off specials, crack crates, make specials, then drop and refill. */
  private clearStep(forced: Array<[number, number]> | null, swapAt: [number, number] | null): Step {
    const step: Step = { cleared: [], made: [], fell: false, sandCleared: [], cracked: [], after: [] };
    const kill = new Set<string>(), makes: Array<{ x: number; y: number; p: Piece }> = [];
    if (forced) for (const [x, y] of forced) kill.add(`${x},${y}`);
    else {
      const runs = this.runs();
      if (!runs.length) return step;
      const count = new Map<string, number>();
      for (const r of runs) for (const [x, y] of r.cells) { kill.add(`${x},${y}`); count.set(`${x},${y}`, (count.get(`${x},${y}`) ?? 0) + 1); }
      for (const r of runs) {
        const at = (swapAt && r.cells.find(([x, y]) => x === swapAt[0] && y === swapAt[1])) || r.cells[Math.floor(r.cells.length / 2)];
        const cross = r.cells.find(([x, y]) => (count.get(`${x},${y}`) ?? 0) > 1);
        const k = this.kindAt(at[0], at[1]);
        let sp: Special = null;
        if (r.cells.length >= 5) sp = "color"; else if (cross && r.dir === "h") sp = "bomb"; else if (r.cells.length === 4) sp = r.dir === "h" ? "row" : "col";
        if (sp) { const c = sp === "bomb" && cross ? cross : at; if (!makes.some((m) => m.x === c[0] && m.y === c[1])) makes.push({ x: c[0], y: c[1], p: { id: this.idc++, k, sp } }); }
      }
    }
    // Specials caught in it go off too (and may set off more).
    const queue = [...kill];
    while (queue.length) {
      const [x, y] = queue.shift()!.split(",").map(Number), p = this.b[y][x];
      if (!p || !p.sp || p.k < 0) continue;
      const add = (cx: number, cy: number) => { const key = `${cx},${cy}`; if (this.inside(cx, cy) && !kill.has(key)) { kill.add(key); queue.push(key); } };
      if (p.sp === "row") for (let i = 0; i < COLS; i++) add(i, y);
      if (p.sp === "col") for (let i = 0; i < ROWS; i++) add(x, i);
      if (p.sp === "bomb") for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) add(x + dx, y + dy);
      if (p.sp === "color") { const k = p.k; for (let cy = 0; cy < ROWS; cy++) for (let cx = 0; cx < COLS; cx++) if (this.kindAt(cx, cy) === k) add(cx, cy); }
    }
    // Crates next to (or caught in) what's cleared crack.
    const crack = new Set<string>();
    for (const key of kill) {
      const [x, y] = key.split(",").map(Number);
      if (this.b[y][x]?.k === -2) crack.add(key);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (this.b[y + dy]?.[x + dx]?.k === -2) crack.add(`${x + dx},${y + dy}`);
    }
    for (const key of crack) {
      const [x, y] = key.split(",").map(Number), p = this.b[y][x]!;
      p.hp = (p.hp ?? 1) - 1; step.cracked.push([x, y]);
      if (p.hp <= 0) { step.cleared.push({ x, y, p }); this.collected.crate = (this.collected.crate ?? 0) + 1; this.b[y][x] = null; }
    }
    for (const key of kill) {
      const [x, y] = key.split(",").map(Number), p = this.b[y][x];
      if (!p || p.k < 0) continue;
      step.cleared.push({ x, y, p }); this.collected[p.k] = (this.collected[p.k] ?? 0) + 1;
      if (this.sand[y][x]) { this.sand[y][x] = false; step.sandCleared.push([x, y]); this.collected.sand = (this.collected.sand ?? 0) + 1; }
      this.b[y][x] = null;
    }
    for (const m of makes) { this.b[m.y][m.x] = m.p; step.made.push(m); }
    // Drop and refill.
    for (let x = 0; x < COLS; x++) {
      let w = ROWS - 1;
      for (let y = ROWS - 1; y >= 0; y--) { const p = this.b[y][x]; if (p) { if (w !== y) { this.b[w][x] = p; this.b[y][x] = null; step.fell = true; } w--; } }
      for (let y = w; y >= 0; y--) { this.b[y][x] = { id: this.idc++, k: Math.floor(this.next() * this.kinds), sp: null }; step.fell = true; }
    }
    step.after = this.cells();
    return step;
  }

  /** The hammer: smash one piece (or crack a crate). */
  smash(x: number, y: number): Step[] {
    const p = this.b[y]?.[x];
    if (!p) return [];
    const steps = [this.clearStep([[x, y]], null)];
    for (let i = 0; i < 40; i++) { const s = this.clearStep(null, null); if (!s.cleared.length) break; steps.push(s); }
    if (!this.hasMove()) this.shuffle();
    return steps;
  }

  /** Every piece where it is now (for drawing). */
  cells(): Cell[] {
    const out: Cell[] = [];
    for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const p = this.b[y][x]; if (p) out.push({ id: p.id, x, y, k: p.k, sp: p.sp, hp: p.hp }); }
    return out;
  }
  progress(goals: Goal[]) { return goals.map((g) => Math.min(g.need, this.collected[String(g.kind)] ?? 0)); }
  done(goals: Goal[]) { return goals.every((g, i) => this.progress(goals)[i] >= g.need); }
}

/** Stars by moves left when the goals are done: 5+ ⭐⭐⭐, 2+ ⭐⭐, else ⭐. */
export const matchStars = (movesLeft: number) => (movesLeft >= 5 ? 3 : movesLeft >= 2 ? 2 : 1);
