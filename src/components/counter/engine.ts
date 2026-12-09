// The counter kitchen's rules, shared by every cooking game (Kitchen Rush at KFC and McDonald's, Karak Rush at the
// café). No walking: you stand at the counter and move the food. Raw food goes onto a cooker's slots; when it's ready
// you drag it onto a plate (or straight to the customer); a combo is built on one plate and the whole plate is dragged
// to the customer. Food left on the cooker burns. Plain data and plain functions: the board (CounterBoard.tsx) draws
// it, ticks it and turns drags and taps into `drop` and `tap`.

export interface CItem { name: string; icon: string; coins?: number; dish?: boolean; from?: number }
export interface CStation {
  id: string; label: string; icon: string;
  /** The level (or café day) it opens. */
  from: number;
  /** cook: slots that cook `makes` in `secs`; source: an endless box of `makes`; add: drop `from` on it to make `to`; bin. */
  kind: "cook" | "source" | "add" | "bin";
  makes?: string; secs?: number; burns?: boolean; slots?: number;
  /** cook: drop one of these on an empty slot to cook something else instead (cheese in the oven → kunafa). */
  inputs?: Record<string, string>;
  adds?: Array<{ from: string; to: string }>;
}
export interface CounterDef { items: Record<string, CItem>; stations: CStation[] }

export interface Rules {
  level: number; seconds: number;
  /** Seconds between customers (± 25%), and the patience of a customer ordering n items. */
  spawn: number; patience: (n: number) => number;
  menu: string[]; orderSize: (r: number) => number;
  plates: number; plateSize: number;
  /** Cooking time multiplier (upgrades make it faster). */
  cookX: number;
  burnAfter: number; comboSeconds: number; comboBonus: number;
  tip: (value: number, frac: number, vip: boolean) => number;
  /** Coins lost for a customer who walks out, and for food burnt or binned. */
  fine: (value: number) => number; waste: (item: string) => number;
  vips?: string[]; vipEvery?: number;
  /** Customers' seats along the counter. */
  seats: number;
}

export interface Cell { item: string | null; start: number; dur: number; safe?: boolean }
export interface Customer {
  id: number; seat: number; order: string[]; size: number; patience: number; max: number; value: number;
  vip: string | null; state: "wait" | "happy" | "angry"; leaveAt: number;
}
export interface Pop { id: number; text: string; at: number; where: string }
export interface Live {
  v: 2; t: number; len: number; coins: number; served: number; lost: number; burnt: number; waste: number; fines: number;
  combo: number; lastServe: number; nextId: number; spawnIn: number; vipIn: number;
  cells: Record<string, Cell[]>; plates: string[][]; customers: Customer[]; pops: Pop[]; over: boolean;
}

/** Where a drag starts or ends. */
export type Spot =
  | { k: "cell"; st: string; i: number }
  | { k: "station"; st: string }
  | { k: "plate"; i: number }
  | { k: "plateItem"; i: number; j: number }
  | { k: "cust"; id: number };

export const spotKey = (s: Spot) => (s.k === "cell" ? `cell:${s.st}:${s.i}` : s.k === "station" ? `station:${s.st}` : s.k === "plate" ? `plate:${s.i}` : s.k === "plateItem" ? `pi:${s.i}:${s.j}` : `cust:${s.id}`);
export function parseSpot(key: string): Spot | null {
  const p = key.split(":");
  if (p[0] === "cell") return { k: "cell", st: p[1], i: +p[2] };
  if (p[0] === "station") return { k: "station", st: p[1] };
  if (p[0] === "plate") return { k: "plate", i: +p[1] };
  if (p[0] === "pi") return { k: "plateItem", i: +p[1], j: +p[2] };
  if (p[0] === "cust") return { k: "cust", id: +p[1] };
  return null;
}

const rnd = () => Math.random();
export const open = (def: CounterDef, level: number) => def.stations.filter((s) => s.from <= level);
export const itemOf = (def: CounterDef, id: string): CItem => def.items[id] ?? { name: "Burnt food", icon: "💨" };

export function freshLive(def: CounterDef, r: Rules): Live {
  return {
    v: 2, t: 0, len: r.seconds, coins: 0, served: 0, lost: 0, burnt: 0, waste: 0, fines: 0, combo: 0, lastServe: -99, nextId: 1,
    spawnIn: 1.2, vipIn: r.vipEvery ?? 0,
    cells: Object.fromEntries(def.stations.filter((s) => s.kind === "cook").map((s) => [s.id, Array.from({ length: s.slots ?? 2 }, () => ({ item: null, start: 0, dur: 0 }))])),
    plates: Array.from({ length: r.plates }, () => []), customers: [], pops: [], over: false,
  };
}

export const ready = (s: Live, c: Cell) => !!c.item && s.t >= c.start + c.dur;
const pop = (s: Live, text: string, where: string) => { s.pops.push({ id: s.nextId++, text, at: s.t, where }); s.pops = s.pops.slice(-8); };

/** One step of the clock: customers come and lose patience, food cooks and burns. Returns what happened (for sounds). */
export function tick(def: CounterDef, r: Rules, s: Live, dt: number): { burnt: number; left: number } {
  const out = { burnt: 0, left: 0 };
  if (s.over) return out;
  s.t += dt;
  const left = s.len - s.t;
  // A new customer at a free seat.
  s.spawnIn -= dt; s.vipIn -= dt;
  const taken = new Set(s.customers.map((c) => c.seat));
  const free = Array.from({ length: r.seats }, (_, i) => i).filter((i) => !taken.has(i));
  if (left > 6 && s.spawnIn <= 0 && free.length && r.menu.length) {
    const n = r.orderSize(rnd());
    const vip = r.vips?.length && r.vipEvery && s.vipIn <= 0 ? r.vips[Math.floor(rnd() * r.vips.length)] : null;
    if (vip) s.vipIn = r.vipEvery! * (0.8 + rnd() * 0.5);
    const order = Array.from({ length: n }, () => r.menu[Math.floor(rnd() * r.menu.length)]);
    const max = r.patience(n) * (vip ? 0.85 : 1);
    s.customers.push({ id: s.nextId++, seat: free[Math.floor(rnd() * free.length)], order, size: n, patience: max, max, vip, state: "wait", leaveAt: 0,
      value: order.reduce((a, o) => a + (def.items[o]?.coins ?? 0), 0) });
    s.spawnIn = r.spawn * (0.75 + rnd() * 0.5);
  }
  for (const c of s.customers) {
    if (c.state !== "wait") continue;
    c.patience -= dt;
    if (c.patience <= 0 && left > 0) {
      const fine = r.fine(c.value);
      c.state = "angry"; c.leaveAt = s.t + 1.2; s.lost++; s.combo = 0; s.fines += fine; out.left++;
      pop(s, fine ? `😠 Left! −${fine}` : "😠 Walked out!", `seat:${c.seat}`);
    }
  }
  s.customers = s.customers.filter((c) => c.state === "wait" || s.t < c.leaveAt);
  // Burning: food left ready too long.
  for (const st of def.stations) {
    if (st.kind !== "cook" || st.burns === false) continue;
    s.cells[st.id]?.forEach((c, i) => {
      if (c.item && c.item !== "burnt" && !c.safe && s.t >= c.start + c.dur + r.burnAfter) {
        const w = r.waste(c.item);
        c.item = "burnt"; s.burnt++; s.waste += w; out.burnt++;
        pop(s, w ? `💨 Burnt −${w}` : "💨 Burnt!", `cell:${st.id}:${i}`);
      }
    });
  }
  s.pops = s.pops.filter((p) => s.t - p.at < 1.6);
  if (s.t >= s.len) {
    s.over = true;
    for (const c of s.customers) if (c.state === "wait") { c.state = "happy"; c.leaveAt = s.t; }
  }
  return out;
}

// ---------------------------------------------------------------- what you're holding

/** The item a drag picks up, if any (a whole plate isn't an item). */
export function itemAt(def: CounterDef, s: Live, at: Spot): string | null {
  if (at.k === "cell") { const c = s.cells[at.st]?.[at.i]; return c && ready(s, c) ? c.item : null; }
  if (at.k === "plateItem") return s.plates[at.i]?.[at.j] ?? null;
  if (at.k === "station") { const st = def.stations.find((x) => x.id === at.st); return st?.kind === "source" ? st.makes ?? null : null; }
  return null;
}
/** Can a drag start here? */
export function canPick(def: CounterDef, r: Rules, s: Live, at: Spot): boolean {
  if (s.over) return false;
  if (at.k === "plate") return (s.plates[at.i]?.length ?? 0) > 0;
  if (at.k === "station") { const st = def.stations.find((x) => x.id === at.st); return !!st && st.from <= r.level && (st.kind === "source" || st.kind === "cook"); }
  return !!itemAt(def, s, at);
}
function take(s: Live, at: Spot) {
  if (at.k === "cell") { const c = s.cells[at.st][at.i]; c.item = null; c.safe = false; }
  else if (at.k === "plateItem") s.plates[at.i].splice(at.j, 1);
}
/** Put an item down where it came from's place is taken by something new (a cooked dish turned into another). */
function replace(s: Live, at: Spot, item: string) {
  if (at.k === "cell") { const c = s.cells[at.st][at.i]; c.item = item; c.safe = true; }
  else if (at.k === "plateItem") s.plates[at.i][at.j] = item;
}

/** Serve what you can from `items` to a customer: returns the indexes used. */
function serve(def: CounterDef, r: Rules, s: Live, c: Customer, items: string[]): number[] {
  const used: number[] = [];
  items.forEach((it, i) => { const k = c.order.indexOf(it); if (k >= 0) { c.order.splice(k, 1); used.push(i); } });
  if (!used.length) return used;
  if (c.order.length) {
    // Part of the order: they're happier for it (patience back).
    c.patience = Math.min(c.max, c.patience + c.max * 0.2);
    return used;
  }
  const frac = Math.max(0, c.patience / c.max);
  s.combo = s.t - s.lastServe <= r.comboSeconds ? s.combo + 1 : 1;
  s.lastServe = s.t;
  const tip = Math.round(r.tip(c.value, frac, !!c.vip)), combo = (s.combo - 1) * r.comboBonus, got = c.value + tip + combo;
  s.coins += got; s.served++;
  c.state = "happy"; c.leaveAt = s.t + 1;
  pop(s, `+${got}${tip ? ` (tip ${tip})` : ""}${s.combo > 1 ? ` · combo ×${s.combo}` : ""}`, `seat:${c.seat}`);
  return used;
}

function startCook(def: CounterDef, r: Rules, s: Live, st: CStation, i: number, make: string) {
  const c = s.cells[st.id][i];
  c.item = make; c.start = s.t; c.dur = (st.secs ?? 3) * r.cookX * (make !== st.makes ? 1.2 : 1); c.safe = false;
}

export type Result = "ok" | "served" | "done" | "no";

/** Drop what's at `from` onto `to`. With `dry`, only says whether it would work (to light up where it can go). */
export function drop(def: CounterDef, r: Rules, s: Live, from: Spot, to: Spot, dry = false): Result {
  if (s.over) return "no";
  const station = (id: string) => def.stations.find((x) => x.id === id && x.from <= r.level);
  // A whole plate: onto a customer, or into the bin.
  if (from.k === "plate") {
    const p = s.plates[from.i];
    if (!p?.length) return "no";
    if (to.k === "cust") {
      const c = s.customers.find((x) => x.id === to.id && x.state === "wait");
      if (!c || !p.some((it) => c.order.includes(it))) return "no";
      if (dry) return "ok";
      const used = serve(def, r, s, c, p);
      s.plates[from.i] = p.filter((_, i) => !used.includes(i));
      return c.state === "happy" ? "done" : "served";
    }
    if (to.k === "station" && station(to.st)?.kind === "bin") {
      if (dry) return "ok";
      for (const it of p) { const w = r.waste(it); s.waste += w; }
      s.plates[from.i] = [];
      return "ok";
    }
    if (to.k === "plate" && to.i !== from.i && s.plates[to.i].length + p.length <= r.plateSize) {
      if (dry) return "ok";
      s.plates[to.i].push(...p); s.plates[from.i] = [];
      return "ok";
    }
    return "no";
  }
  // Raw food from a cooker's box onto one of its free slots.
  if (from.k === "station") {
    const st = station(from.st);
    if (st?.kind === "cook") {
      if (to.k !== "cell" || to.st !== st.id) return "no";
      if (s.cells[st.id][to.i]?.item) return "no";
      if (!dry) startCook(def, r, s, st, to.i, st.makes!);
      return "ok";
    }
  }
  const item = itemAt(def, s, from);
  if (!item) return "no";
  if (to.k === "station") {
    const st = station(to.st);
    if (!st) return "no";
    if (st.kind === "bin") {
      if (from.k === "station") return "no";
      if (dry) return "ok";
      if (item !== "burnt") { const w = r.waste(item); s.waste += w; if (w) pop(s, `🗑️ −${w}`, "station:bin"); }
      take(s, from);
      return "ok";
    }
    if (st.kind === "add") {
      const a = st.adds?.find((x) => x.from === item && (def.items[x.to] ? true : false));
      if (!a || (from.k === "station")) return "no";
      if (dry) return "ok";
      // Made into something new; off the cooker it goes onto a plate, if there's room.
      if (from.k === "cell") {
        const p = s.plates.findIndex((x) => x.length < r.plateSize);
        if (p >= 0) { take(s, from); s.plates[p].push(a.to); } else replace(s, from, a.to);
      } else replace(s, from, a.to);
      return "ok";
    }
    if (st.kind === "cook") {
      // Something to cook (cheese into the oven): onto the first free slot.
      const make = st.inputs?.[item];
      const i = s.cells[st.id].findIndex((c) => !c.item);
      if (!make || i < 0) return "no";
      if (!dry) { take(s, from); startCook(def, r, s, st, i, make); }
      return "ok";
    }
    return "no";
  }
  if (to.k === "cell") {
    const st = station(to.st), make = st?.inputs?.[item];
    if (!st || !make || s.cells[st.id][to.i]?.item) return "no";
    if (!dry) { take(s, from); startCook(def, r, s, st, to.i, make); }
    return "ok";
  }
  if (item === "burnt") return "no";
  if (to.k === "plate" || to.k === "plateItem") {
    if (from.k === "plateItem" && from.i === to.i) return "no";
    const p = s.plates[to.i];
    if (!p || p.length >= r.plateSize) return "no";
    if (dry) return "ok";
    take(s, from); p.push(item);
    return "ok";
  }
  if (to.k === "cust") {
    const c = s.customers.find((x) => x.id === to.id && x.state === "wait");
    if (!c || !c.order.includes(item)) return "no";
    if (dry) return "ok";
    take(s, from);
    serve(def, r, s, c, [item]);
    return c.state === "happy" ? "done" : "served";
  }
  return "no";
}

// ---------------------------------------------------------------- taps: the quick way

/** The plate an item should go on: one already building an order that wants it, else the first with room. */
function plateFor(r: Rules, s: Live, item: string): number {
  const waiting = s.customers.filter((c) => c.state === "wait");
  const fits = (p: string[]) => waiting.some((c) => { const left = [...c.order]; for (const x of [...p, item]) { const k = left.indexOf(x); if (k < 0) return false; left.splice(k, 1); } return true; });
  const room = s.plates.map((p, i) => ({ p, i })).filter(({ p }) => p.length < r.plateSize);
  return (room.find(({ p }) => p.length && fits(p)) ?? room.find(({ p }) => !p.length) ?? room[0])?.i ?? -1;
}
/** The customer a plate (or an item) suits best: the one it serves most of. */
function custFor(s: Live, items: string[]): number {
  let best = -1, most = 0;
  for (const c of s.customers) {
    if (c.state !== "wait") continue;
    const left = [...c.order]; let n = 0;
    for (const it of items) { const k = left.indexOf(it); if (k >= 0) { left.splice(k, 1); n++; } }
    const done = n === c.order.length ? 0.5 : 0;
    if (n + done > most) { most = n + done; best = c.id; }
  }
  return best;
}

/** A tap: the next obvious thing for what you tapped. */
export function tap(def: CounterDef, r: Rules, s: Live, at: Spot): Result {
  if (s.over) return "no";
  if (at.k === "station") {
    const st = def.stations.find((x) => x.id === at.st);
    if (!st || st.from > r.level) return "no";
    if (st.kind === "cook") {
      const i = s.cells[st.id].findIndex((c) => !c.item);
      return i < 0 ? "no" : drop(def, r, s, at, { k: "cell", st: st.id, i });
    }
    if (st.kind === "source") { const p = plateFor(r, s, st.makes!); return p < 0 ? "no" : drop(def, r, s, at, { k: "plate", i: p }); }
    if (st.kind === "add") {
      // The first thing it can make something of: on a plate, then on a cooker.
      for (let i = 0; i < s.plates.length; i++) for (let j = 0; j < s.plates[i].length; j++) {
        if (st.adds?.some((a) => a.from === s.plates[i][j])) return drop(def, r, s, { k: "plateItem", i, j }, at);
      }
      for (const [id, cells] of Object.entries(s.cells)) for (let i = 0; i < cells.length; i++) {
        if (ready(s, cells[i]) && st.adds?.some((a) => a.from === cells[i].item)) return drop(def, r, s, { k: "cell", st: id, i }, at);
      }
    }
    return "no";
  }
  if (at.k === "cell") {
    const c = s.cells[at.st]?.[at.i];
    if (!c) return "no";
    if (!c.item) return drop(def, r, s, { k: "station", st: at.st }, at);
    if (c.item === "burnt") return drop(def, r, s, at, { k: "station", st: "bin" });
    if (!ready(s, c)) return "no";
    // Something that's made into something else goes there first (a patty onto a bun).
    const adder = def.stations.find((x) => x.kind === "add" && x.from <= r.level && x.adds?.some((a) => a.from === c.item));
    if (adder && !def.items[c.item]?.dish) return drop(def, r, s, at, { k: "station", st: adder.id });
    const p = plateFor(r, s, c.item);
    return p < 0 ? "no" : drop(def, r, s, at, { k: "plate", i: p });
  }
  if (at.k === "plate" || at.k === "plateItem") {
    const p = s.plates[at.i];
    const id = p?.length ? custFor(s, p) : -1;
    return id < 0 ? "no" : drop(def, r, s, { k: "plate", i: at.i }, { k: "cust", id });
  }
  if (at.k === "cust") {
    const c = s.customers.find((x) => x.id === at.id && x.state === "wait");
    if (!c) return "no";
    let best = -1, most = 0;
    s.plates.forEach((p, i) => { const n = p.filter((it) => c.order.includes(it)).length; if (n > most) { most = n; best = i; } });
    return best < 0 ? "no" : drop(def, r, s, { k: "plate", i: best }, at);
  }
  return "no";
}

// ---------------------------------------------------------------- a hint for new players

export function hint(def: CounterDef, r: Rules, s: Live): string {
  const waiting = s.customers.filter((c) => c.state === "wait");
  if (!waiting.length) return s.t < 4 ? "Customers are coming. Get ready!" : "Waiting for customers…";
  const want = waiting.flatMap((c) => c.order);
  const burnt = Object.values(s.cells).some((cs) => cs.some((c) => c.item === "burnt"));
  if (burnt) return "Drag the burnt food into the bin 🗑️";
  if (s.plates.some((p) => p.some((it) => want.includes(it)))) return "Drag the plate onto the customer who ordered it";
  for (const cs of Object.values(s.cells)) for (const c of cs) {
    if (ready(s, c) && c.item && want.includes(c.item)) return `${itemOf(def, c.item).icon} is ready: drag it onto a plate or the customer`;
  }
  const need = want[0];
  const cooker = def.stations.find((x) => x.kind === "cook" && x.makes === need);
  if (cooker) return `Drag ${cooker.icon} from the ${cooker.label.toLowerCase()} box onto a free slot (or tap it)`;
  const box = def.stations.find((x) => x.kind === "source" && x.makes === need);
  if (box) return `Drag ${itemOf(def, need).icon} from ${box.label.toLowerCase()} onto a plate`;
  const adder = def.stations.find((x) => x.kind === "add" && x.adds?.some((a) => a.to === need));
  const a = adder?.adds?.find((x) => x.to === need);
  if (adder && a) return `Drag ${itemOf(def, a.from).icon} onto ${adder.icon} ${adder.label.toLowerCase()} to make ${itemOf(def, need).name.toLowerCase()}`;
  const input = def.stations.find((x) => x.inputs && Object.values(x.inputs).includes(need));
  if (input) { const src = Object.entries(input.inputs!).find(([, v]) => v === need)![0]; return `Drag ${itemOf(def, src).icon} into the ${input.label.toLowerCase()} to make ${itemOf(def, need).name.toLowerCase()}`; }
  return "";
}

// ---------------------------------------------------------------- pause and come back

const SAVE_HOURS = 24;
export interface Saved<T> { at: number; live: Live; extra: T }
export function saveShift<T>(key: string, live: Live, extra: T) {
  try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), live, extra } satisfies Saved<T>)); } catch { /* storage full or blocked */ }
}
export function loadShift<T>(key: string): Saved<T> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const s = JSON.parse(raw) as Saved<T>;
    if (s?.live?.v !== 2 || Date.now() - s.at > SAVE_HOURS * 3600 * 1000 || s.live.over) { localStorage.removeItem(key); return null; }
    return s;
  } catch { return null; }
}
export function clearShift(key: string) { try { localStorage.removeItem(key); } catch { /* blocked */ } }
