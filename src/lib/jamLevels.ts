// Traffic Jam's levels, made from the level number (the same level is the same jam for everyone, on every phone).
// A junction of cols × rows cells, packed with cars and trucks, each facing one way along its length. Tap a car and it
// drives forward: if nothing is in its way to the edge it leaves; if something is, it crashes into it and backs up.
// Every jam can be cleared: cars that could never get out (boxed in for good) are taken away before you see it.
// Harder as you go: bigger junctions, more and longer vehicles, concrete barriers, and every fifth level against the clock.

export type Axis = "h" | "v";
export interface JamCar { id: number; x: number; y: number; len: number; axis: Axis; dir: 1 | -1; color: string; kind: "car" | "taxi" | "truck" | "bus" }
export interface JamLevel { level: number; cols: number; rows: number; cars: JamCar[]; barriers: Array<[number, number]>; moves: number; seconds: number | null; area: string }

export const JAM_AREAS = ["Deira", "Bur Dubai", "Karama", "Sheikh Zayed Road", "Downtown", "Business Bay", "Dubai Marina", "Jumeirah", "Al Barsha", "Abu Dhabi Corniche", "Doha West Bay"];
const COLORS = ["#ef4444", "#3b82f6", "#22c55e", "#f59e0b", "#a855f7", "#ec4899", "#14b8a6", "#f97316", "#64748b", "#eab308", "#0ea5e9", "#e11d48"];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const cellsOf = (c: JamCar): Array<[number, number]> => Array.from({ length: c.len }, (_, i) => (c.axis === "h" ? [c.x + i, c.y] : [c.x, c.y + i]) as [number, number]);
/** The cell just in front of a car. */
const front = (c: JamCar): [number, number] => (c.axis === "h" ? [c.dir > 0 ? c.x + c.len : c.x - 1, c.y] : [c.x, c.dir > 0 ? c.y + c.len : c.y - 1]);

/** What's in a car's way to the edge: null when it can drive out, otherwise how many cells it gets before it hits, and what. */
export function blocker(c: JamCar, cars: JamCar[], barriers: Array<[number, number]>, cols: number, rows: number): { gap: number; car: JamCar | null } | null {
  const occ = new Map<string, JamCar | null>();
  for (const o of cars) if (o.id !== c.id) for (const [x, y] of cellsOf(o)) occ.set(`${x},${y}`, o);
  for (const [x, y] of barriers) occ.set(`${x},${y}`, null);
  let [x, y] = front(c), gap = 0;
  const dx = c.axis === "h" ? c.dir : 0, dy = c.axis === "v" ? c.dir : 0;
  while (x >= 0 && y >= 0 && x < cols && y < rows) {
    const k = `${x},${y}`;
    if (occ.has(k)) return { gap, car: occ.get(k) ?? null };
    x += dx; y += dy; gap++;
  }
  return null;
}

/** Cars that can't ever get out (once everything that can has left). */
function stuck(cars: JamCar[], barriers: Array<[number, number]>, cols: number, rows: number): JamCar[] {
  let left = [...cars], moved = true;
  while (moved && left.length) {
    moved = false;
    for (const c of left) if (!blocker(c, left, barriers, cols, rows)) { left = left.filter((o) => o !== c); moved = true; }
  }
  return left;
}

export function jamLevel(level: number): JamLevel {
  const n = Math.max(1, Math.floor(level));
  const r = rng(n * 9973 + 17);
  const cols = Math.min(7, 4 + Math.floor(n / 5)), rows = Math.min(9, cols + 2);
  const density = Math.min(0.8, 0.42 + n * 0.013);
  const want = Math.max(3, Math.round((cols * rows * density) / 2.2));
  const barriers: Array<[number, number]> = [];
  const nb = n >= 8 ? Math.min(4, 1 + Math.floor((n - 8) / 10)) : 0;
  const used = new Set<string>();
  for (let i = 0; i < nb * 20 && barriers.length < nb; i++) {
    const x = Math.floor(r() * cols), y = Math.floor(r() * rows), k = `${x},${y}`;
    if (!used.has(k)) { used.add(k); barriers.push([x, y]); }
  }
  const cars: JamCar[] = [];
  for (let tries = 0; tries < want * 30 && cars.length < want; tries++) {
    const axis: Axis = r() < 0.5 ? "h" : "v";
    const big = n >= 4 && r() < Math.min(0.35, 0.12 + n * 0.008);
    const len = big ? 3 : 2;
    const x = Math.floor(r() * (axis === "h" ? cols - len + 1 : cols)), y = Math.floor(r() * (axis === "v" ? rows - len + 1 : rows));
    const c: JamCar = { id: cars.length + 1, x, y, len, axis, dir: r() < 0.5 ? 1 : -1, color: COLORS[Math.floor(r() * COLORS.length)],
      kind: big ? (r() < 0.5 ? "truck" : "bus") : r() < 0.15 ? "taxi" : "car" };
    if (cellsOf(c).some(([cx, cy]) => used.has(`${cx},${cy}`))) continue;
    // Only if the jam can still be cleared with it.
    if (stuck([...cars, c], barriers, cols, rows).length) continue;
    for (const [cx, cy] of cellsOf(c)) used.add(`${cx},${cy}`);
    cars.push(c);
  }
  const live = cars;
  const slack = Math.max(1, 5 - Math.floor(n / 8));
  const timed = n % 5 === 0;
  return { level: n, cols, rows, cars: live, barriers, moves: live.length + slack, seconds: timed ? Math.round(20 + live.length * 2.2) : null,
    area: JAM_AREAS[Math.floor((n - 1) / 20) % JAM_AREAS.length] };
}

/** Stars for a cleared jam: no crashes ⭐⭐⭐, one or two ⭐⭐, more ⭐. */
export const jamStars = (crashes: number) => (crashes === 0 ? 3 : crashes <= 2 ? 2 : 1);
