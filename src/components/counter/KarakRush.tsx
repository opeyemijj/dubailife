"use client";
/* eslint-disable react-hooks/immutability -- the game's live state is moved outside React, as in every game here */

// Karak Rush: the café game (a time-management cooking game, Dubai Life's own), on the counter kitchen every cooking
// game shares (src/components/counter: engine + CounterBoard). You run the Karak House counter, no walking: drag the food.
//   kettle → karak · drag a karak onto the saffron jar → saffron karak · sweets pan → luqaimat ·
//   oven → manakish, or drag cheese from the fridge into the oven for kunafa · bin: drag anything in to throw it away.
// A combo goes on one plate and the plate goes to the customer. Food left too long burns. Quick service earns tips and
// combos; a shift is 2½ minutes, with 1–3 stars against the day's target. Each day adds a dish and more customers;
// story characters drop in as VIPs. Coins are paid out as game AED by the server (karak_end), which also counts every
// order for café tournaments, races and events. Upgrades are bought with AED. Pause any time; a shift left mid-way can
// be continued for 24 hours.

import { guestPay, noteShiftDone } from "@/lib/firstDay";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCitizen } from "@/lib/citizenStore";
import { supabase } from "@/lib/supabase/client";
import { useMoney } from "@/lib/money";
import { emitGems } from "@/lib/gems";
import { STORY } from "@/lib/playloops";
import ENG from "@/data/engagement/engagement.json";
import { continuePrice, errorText, lgDemo, lgDemoBoosters, lgDemoChest, lgDemoLoseLife, lgRefill } from "@/lib/levelGames";
import { BoosterPicker, ContinueOffer, LivesPill, MoneyLines, NEAR_TARGET, OutOfLives, type Tone } from "@/components/levelgames/LevelUI";
import { CounterBoard, type Theme } from "@/components/counter/CounterBoard";
import { clearShift, freshLive, loadShift, saveShift, type CounterDef, type Live, type Rules } from "@/components/counter/engine";
import { gameAudio } from "@/utils/gameAudio";

const CFG = ENG.karakRush;
type Dish = keyof typeof CFG.menu;
const DISHES = Object.keys(CFG.menu) as Dish[];
const CAST = STORY.cast as Record<string, { name: string; icon: string }>;
const VIPS = ["noor", "karim", "lina", "omar", "zara"];
const NAME = Object.fromEntries(DISHES.map((d) => [d, CFG.menu[d].name])) as Record<Dish, string>;

/** The café's counter: what's made where (cooking times are the config's, faster with the stoves upgrade). */
const CAFE: CounterDef = {
  items: { ...Object.fromEntries(DISHES.map((d) => [d, { name: CFG.menu[d].name, icon: CFG.menu[d].icon, coins: CFG.menu[d].coins, dish: true, from: CFG.menu[d].from }])), cheese: { name: "Cheese", icon: "🧀" } },
  stations: [
    { id: "kettle", label: "Kettle", icon: "🫖", kind: "cook", makes: "karak", secs: CFG.stations.kettle, slots: 3, from: 1 },
    { id: "sweets", label: "Sweets pan", icon: "🍩", kind: "cook", makes: "luqaimat", secs: CFG.stations.sweets, slots: 2, from: 1 },
    { id: "oven", label: "Oven", icon: "🔥", kind: "cook", makes: "manakish", secs: CFG.stations.oven, slots: 2, inputs: { cheese: "kunafa" }, from: CFG.menu.manakish.from },
    { id: "saffron", label: "Saffron", icon: "🧡", kind: "add", adds: [{ from: "karak", to: "saffron" }], from: CFG.menu.saffron.from },
    { id: "fridge", label: "Cheese", icon: "🧀", kind: "source", makes: "cheese", from: CFG.menu.kunafa.from },
    { id: "bin", label: "Bin", icon: "🗑️", kind: "bin", from: 1 },
  ],
};

const lvl = (up: Record<string, number>, id: string) => Number(up?.[id] ?? 0);
const unlocked = (day: number) => DISHES.filter((d) => CFG.menu[d].from <= day);
const D = CFG.days;
const spawnEvery = (day: number) => Math.max(D.spawnMin, D.spawnStart - D.spawnStep * (day - 1));
const patienceFor = (day: number, up: Record<string, number>) => Math.max(D.patienceMin, D.patienceStart - D.patienceStep * (day - 1)) * (1 + 0.15 * lvl(up, "patience"));
/** What wasting a dish costs (in coins). */
const wasteOf = (it: string) => (it in CFG.menu ? Math.round(CFG.menu[it as Dish].coins * CFG.money.wastePct / 100) : 0);

/** A shift's rules: the day, the upgrades and the boosters. */
function rulesFor(day: number, up: Record<string, number>, boosters: string[], extra: number): Rules {
  const calm = boosters.includes("calm");
  return {
    level: day, seconds: CFG.shiftSeconds + extra, spawn: spawnEvery(day), menu: unlocked(day), seats: 4,
    patience: (n) => patienceFor(day, up) * (n === 2 ? 1.35 : 1) * (calm ? 1.3 : 1),
    orderSize: (r) => (day >= D.twoItemsFrom && r < 0.45 ? 2 : 1),
    plates: 2 + (lvl(up, "tray") > 0 ? 1 : 0), plateSize: 4, cookX: Math.pow(0.85, lvl(up, "stoves")),
    burnAfter: CFG.stations.burnAfter, comboSeconds: CFG.comboSeconds, comboBonus: CFG.comboBonus,
    tip: (v, frac, vip) => v * 0.5 * frac * (1 + 0.2 * lvl(up, "decor")) * (vip ? 2 : 1),
    fine: (v) => Math.round(v * CFG.money.walkoutPct / 100), waste: wasteOf,
    vips: VIPS, vipEvery: 40 + day * 2,
  };
}
function liveFor(r: Rules, boosters: string[]): Live {
  const s = freshLive(CAFE, r);
  // Pre-brewed: a karak ready in the kettle and luqaimat in the pan.
  if (boosters.includes("prebrew")) { s.cells.kettle[0] = { item: "karak", start: -1, dur: 0.5 }; s.cells.sweets[0] = { item: "luqaimat", start: -1, dur: 0.5 }; }
  return s;
}

// Renovations: the counter and the stripe.
const RENO_COUNTER = ["#8b5a2b", "#b8860b", "#0f766e"], RENO_LIGHT = ["#14b8a6", "#f472b6", "#fbbf24"];

// ---------------------------------------------------------------- the game


type Phase = "menu" | "play" | "continue" | "done";
interface Result {
  served: number; coins: number; stars: number; aed: number; nextDay: boolean; pack: boolean; paidOut: boolean;
  paid?: boolean; takings?: number; waste?: number; fines?: number; taken?: number; stock?: number; net?: number;
  chest?: { aed: number; level: number } | null; lives?: number; max?: number; nextAt?: string | null; balance?: number;
}
interface RushState {
  day: number; upgrades: Record<string, number>; best: Record<string, number>; stars: number; target: number; balance: number; paidToday: number; dailyPaid: number;
  stock: number; boosters: Record<string, number>; chests: number; lives: number; max: number; nextAt: string | null;
}
interface Shift { id: number; day: number; target: number; upgrades: Record<string, number>; paid: boolean; stock: number; boosters: string[]; extra: number; continues: number }
const TONE: Tone = { panel: "from-amber-900 to-stone-950", accent: "bg-amber-400", accentText: "text-amber-950", node: "bg-amber-700 text-white" };
const PER = CFG.aedPerCoin;
const stockFor = (target: number) => Math.ceil(target * CFG.money.stockPct / 100) * PER;

export function KarakRush({ onClose, reno = {}, demo, onResult }: { onClose: () => void; reno?: Record<string, number>;
  /** The shift has ended (the guest's first shift uses it): AED paid and stars. */
  onResult?: (r: { aed: number; stars: number }) => void;
  /** Development only (/dev/karak): play without the server, starting on this day. Nothing is saved or paid. */
  demo?: { day: number } }) {
  const { citizen } = useCitizen();
  const money = useMoney();
  const [state, setState] = useState<RushState | null>(null);
  const [phase, setPhase] = useState<Phase>("menu");
  const [shift, setShift] = useState<Shift | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [live] = useState<{ current: Live }>(() => ({ current: freshLive(CAFE, rulesFor(1, {}, [], 0)) }));
  const [lost, setLost] = useState(0);
  const saveKey = `dl-shift:karak:${demo ? "demo" : citizen?.id ?? "me"}`;
  const [resume, setResume] = useState<{ shift: Shift; left: number } | null>(null);
  // Development only: the dev page's tests read and steer the game.
  useEffect(() => { if (demo) (window as unknown as { __KR: unknown }).__KR = { live }; });

  const load = useCallback(async () => {
    // A shift left mid-way (paused, then closed): offered to continue.
    const sv = loadShift<{ shift: Shift }>(saveKey);
    setResume(sv ? { shift: sv.extra.shift, left: Math.max(0, Math.ceil(sv.live.len - sv.live.t)) } : null);
    if (demo) {
      const d = lgDemo("karak", demo.day), day = Math.max(demo.day, d.level), target = CFG.days.targetStart + CFG.days.targetStep * (day - 1);
      setState({ day, upgrades: {}, best: {}, stars: 0, target, balance: d.balance, paidToday: d.paidToday, dailyPaid: d.dailyPaid,
        stock: stockFor(target), boosters: { ...d.boosters }, chests: d.chests, lives: d.lives, max: d.max, nextAt: d.nextAt });
      return;
    }
    const { data, error: e } = await supabase().rpc("karak_state");
    if (e) setError("Couldn't open the café. Try again."); else setState(data as RushState);
  }, [saveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);

  const day = shift?.day ?? state?.day ?? 1;
  const rules = useMemo(() => rulesFor(day, shift?.upgrades ?? {}, shift?.boosters ?? [], shift?.extra ?? 0), [day, shift?.upgrades, shift?.boosters, shift?.extra]);

  const start = async () => {
    setError(null);
    if (busy) return;
    setBusy(true);
    let data: unknown = null, e: { message?: string } | null = null;
    if (demo) {
      // The server's rules, in memory: lives, stock for a paid shift, boosters.
      const d = lgDemo("karak", demo.day);
      try {
        if (d.lives <= 0) throw { message: "no_lives" };
        const paid = d.paidToday < d.dailyPaid, stock = paid ? stockFor(state?.target ?? 100) : 0;
        if (d.balance < stock) throw { message: "not_enough_aed" };
        d.balance -= stock;
        const used = lgDemoBoosters(d, "karak", picked);
        if (paid) d.paidToday++;
        const ot = used.includes("overtime") ? (CFG.boosters.find((b) => b.id === "overtime") as { seconds?: number })?.seconds ?? 0 : 0;
        data = { shift: Date.now(), day: state?.day ?? demo.day, target: state?.target ?? 100, upgrades: {}, paid, stock, boosters: used, extra: ot };
      } catch (x) { e = x as { message?: string }; }
    } else ({ data, error: e } = await supabase().rpc("karak_start", { p_boosters: picked }));
    setBusy(false);
    if (e || !data) { setError(e ? errorText(e) : "Couldn't start the shift. Try again."); void load(); return; }
    const sh = data as { shift: number; day: number; target: number; upgrades: Record<string, number>; paid?: boolean; stock?: number; boosters?: string[]; extra?: number };
    const next: Shift = { id: sh.shift, day: sh.day, target: sh.target, upgrades: sh.upgrades, paid: sh.paid ?? true, stock: sh.stock ?? 0, boosters: sh.boosters ?? [], extra: sh.extra ?? 0, continues: 0 };
    clearShift(saveKey); setResume(null);
    setShift(next);
    setPicked([]);
    emitGems();
    live.current = liveFor(rulesFor(next.day, next.upgrades, next.boosters, next.extra), next.boosters);
    setResult(null);
    setPhase("play");
    gameAudio.playConfirmSound();
  };
  const carryOn = () => {
    const sv = loadShift<{ shift: Shift }>(saveKey);
    if (!sv) { setResume(null); return; }
    setShift(sv.extra.shift);
    live.current = sv.live;
    setResult(null); setResume(null);
    setPhase("play");
    gameAudio.playConfirmSound();
  };
  const save = () => { if (shift) saveShift(saveKey, live.current, { shift }); };

  const target = shift?.target ?? state?.target ?? 100;
  const starsFor = (coins: number) => (coins >= 2 * target ? 3 : coins * 2 >= 3 * target ? 2 : coins >= target ? 1 : 0);

  // The shift ends: the server checks it and pays.
  const [ending, setEnding] = useState(false);
  const finish = () => {
    if (ending || !shift) return;
    setEnding(true);
    const s = live.current;
    setLost(s.lost);
    const end = demo ? Promise.resolve({ data: demoEnd(shift, s, starsFor(s.coins)), error: null })
      : supabase().rpc("karak_end", { p_shift: shift.id, p_served: s.served, p_coins: s.coins, p_stars: starsFor(s.coins), p_waste: s.waste, p_fines: s.fines });
    void Promise.resolve(end).then(({ data, error: e }) => {
      setEnding(false);
      clearShift(saveKey);
      if (e) setError(/too_short/.test(e.message) ? "That shift was too short to count." : "Couldn't save the shift.");
      const r = (data as Result) ?? { served: s.served, coins: s.coins, stars: 0, aed: 0, nextDay: false, pack: false, paidOut: false };
      setResult(r);
      setPhase("done");
      // A shift counts as work (lib/firstDay): the first one unlocks the rest of day 1.
      noteShiftDone();
      onResult?.({ aed: r.aed, stars: r.stars });
      emitGems();
      if ((r.net ?? 0) < 0 || !r.stars) gameAudio.sfx("lose"); else { gameAudio.playCoinSound(); gameAudio.sfx("win"); }
      void load();
    });
  };
  // Time's up: just short of the target (within NEAR_TARGET), you're offered overtime (for AED) before the shift is counted.
  const over = () => {
    if (!shift) return;
    const c = live.current.coins;
    // A guest's first shift (demo) has nothing to buy (owner, 2026-12-11): no overtime offer, straight to the result.
    if (!demo && starsFor(c) === 0 && c >= shift.target * NEAR_TARGET && continuePrice(shift.continues) !== null) setPhase("continue"); else finish();
  };
  const overtime = async () => {
    if (!shift || busy) return;
    setBusy(true); setError(null);
    let secs = CFG.continueSeconds, e: { message?: string } | null = null;
    if (demo) {
      const d = lgDemo("karak"), price = continuePrice(shift.continues);
      if (price === null || d.balance < price) e = { message: "not_enough_aed" }; else d.balance -= price;
    } else {
      const r = await supabase().rpc("karak_continue", { p_shift: shift.id });
      e = r.error; if (r.data) secs = (r.data as { seconds: number }).seconds;
    }
    setBusy(false);
    if (e) { setError(errorText(e)); return; }
    emitGems();
    setShift({ ...shift, continues: shift.continues + 1 });
    if (state && demo) setState({ ...state, balance: lgDemo("karak").balance });
    const s = live.current; s.len += secs; s.over = false; s.spawnIn = 0.5;
    setPhase("play");
    gameAudio.playConfirmSound();
  };

  const theme: Theme = { bg: "#2a1a10", wall: "#f5e9d6", stripe: RENO_LIGHT[reno.lights ?? 0] ?? "#14b8a6", counter: RENO_COUNTER[reno.counter ?? 0] ?? "#8b5a2b", top: "#f8fafc", accent: "#fbbf24", accentText: "#451a03", sign: "UNCLE OMAR'S KARAK", tagline: `Day ${day}` };

  return (
    <main className="fixed inset-0 z-[70] bg-gradient-to-b from-amber-900 to-stone-950 select-none touch-none text-white">
      {(phase === "play" || phase === "continue") && shift && (
        <CounterBoard key={shift.id} me={citizen?.look} def={CAFE} rules={rules} live={live} theme={theme} title={`☕ Karak House · Day ${day}`} target={target} hints={day <= 2}
          paused={phase !== "play" || ending} onSave={save} onOver={over} onLeave={() => { save(); setPhase("menu"); void load(); }}
          onGiveUp={() => { live.current.over = true; }} giveUpLabel="End the shift now"
          vipOf={(id) => CAST[id]}
          status={shift.paid ? (v) => {
            const net = (v.coins - v.waste - v.fines) * PER - shift.stock;
            return <span><span className="text-white/70">{v.waste || v.fines ? `Lost ${money((v.waste + v.fines) * PER)} to waste & walk-outs · ` : "No waste yet 👌 · "}</span><span className={net >= 0 ? "text-emerald-200" : "text-rose-200"}>{net >= 0 ? "+" : "−"}{money(Math.abs(net))}</span></span>;
          } : undefined} />
      )}

      {phase === "menu" && (
        <Panel>
          {!state ? <p className="text-center py-10 text-white/60">{error ?? "Opening the café…"}</p> : state.lives <= 0 ? (
            <OutOfLives game="karak" nextAt={state.nextAt} balance={state.balance} tone={TONE} onBack={onClose}
              onRefill={async () => { try { await lgRefill("karak", !!demo); gameAudio.playConfirmSound(); void load(); } catch (x) { setError(errorText(x as { message?: string })); } }} />
          ) : (
            <>
              <div className="flex items-center justify-between"><LivesPill lives={state.lives} max={state.max} nextAt={state.nextAt} />{!demo && <span className="text-xs font-black text-white/70">💳 {money(state.balance)}</span>}</div>
              <p className="text-center text-5xl">☕</p>
              <h1 className="text-center text-3xl font-black">Karak Rush · Day {state.day}</h1>
              <p className="text-center text-sm text-white/70">Serve as many customers as you can in {Math.round(CFG.shiftSeconds / 60 * 10) / 10} minutes. Target: {state.target} coins for ⭐, {Math.ceil(state.target * 1.5)} for ⭐⭐, {state.target * 2} for ⭐⭐⭐.</p>
              {resume && (
                <button onClick={carryOn} className="w-full rounded-2xl bg-emerald-400 text-emerald-950 p-3 text-left shadow-xl">
                  <span className="block text-lg font-black">▶ Continue your shift</span>
                  <span className="block text-xs font-bold">Day {resume.shift.day} · {Math.floor(resume.left / 60)}:{String(resume.left % 60).padStart(2, "0")} left · kept for 24 hours</span>
                </button>
              )}
              <MenuToday day={state.day} />
              {/* A guest's first shift: just the game, paid by how well they serve (no stock, boosters or upgrades to buy). */}
              {demo ? (
                <p className="rounded-2xl bg-black/25 p-3 text-center text-sm text-white/80">💰 You&apos;re paid by how well you serve: aim for ⭐⭐⭐. Burnt food and customers who walk out cost you.</p>
              ) : state.paidToday < state.dailyPaid ? (
                <div className="rounded-2xl bg-black/25 p-3 text-xs space-y-1">
                  <p className="font-black text-sm">💰 The money</p>
                  <p className="text-white/75">Stock for today: <b className="text-white">{money(state.stock)}</b>, paid when you open.</p>
                  <p className="text-white/75">Every coin you take = <b className="text-emerald-300">{money(PER)}</b>. A ⭐⭐⭐ shift makes about <b className="text-emerald-300">{money(state.target * 2 * PER - state.stock)}</b>.</p>
                  <p className="text-white/75">Burnt or binned food costs {CFG.money.wastePct}% of the dish. A customer who walks out: a fine of {CFG.money.walkoutPct}% of their order.</p>
                  <p className="text-white/50">No stars = you lose a ❤️ life. {state.dailyPaid - state.paidToday} paid shifts left today.</p>
                </div>
              ) : <p className="text-center text-xs text-white/60">You&apos;ve had today&apos;s paid shifts: these ones are free practice (no stock, no pay).</p>}
              {!demo && <>
                <p className="text-sm font-black">Boosters for this shift</p>
                <BoosterPicker game="karak" owned={state.boosters} picked={picked} balance={state.balance - (state.paidToday < state.dailyPaid ? state.stock : 0)}
                  onToggle={(id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))} />
              </>}
              {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
              <button disabled={busy} onClick={() => void start()} className="w-full h-14 rounded-2xl bg-amber-400 text-amber-950 text-lg font-black disabled:opacity-50">
                Open the café ▶{!demo && state.paidToday < state.dailyPaid ? ` · ${money(state.stock + picked.reduce((a, id) => a + ((state.boosters[id] ?? 0) > 0 ? 0 : CFG.boosters.find((b) => b.id === id)?.aed ?? 0), 0))}` : ""}
              </button>
              {!demo && state.balance < state.stock && state.paidToday < state.dailyPaid && <a href="/wallet" className="block text-center rounded-2xl bg-emerald-500 text-emerald-950 py-3 text-sm font-black">💳 Not enough for stock · Get AED</a>}
              {!demo && <Upgrades state={state} onBought={() => void load()} />}
              <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Back</button>
            </>
          )}
        </Panel>
      )}

      {phase === "continue" && shift && (
        <Panel>
          <ContinueOffer title="So close!" what={`⏱️ +${CFG.continueSeconds} s overtime`} price={continuePrice(shift.continues) ?? 0} balance={demo ? lgDemo("karak").balance : state?.balance ?? 0} busy={busy} tone={TONE}
            losing={shift.paid ? `a ❤️ life and your ${money(shift.stock)} stock` : "a ❤️ life"} onContinue={() => void overtime()} onGiveUp={finish} />
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
        </Panel>
      )}

      {phase === "done" && result && (
        <Panel>
          <p className="text-center text-5xl">{result.stars ? "⭐".repeat(result.stars) : "😅"}</p>
          <h2 className="text-center text-2xl font-black">{result.stars >= 3 ? "Perfect shift!" : result.stars ? "Shift done!" : "Not quite the target"}</h2>
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat k="Served" v={String(result.served)} /><Stat k="Coins" v={String(result.coins)} /><Stat k="Walked out" v={String(lost)} />
          </div>
          {/* A guest: the pay that waits for their account (the same as on the "You're hired!" card next). */}
          {demo ? (
            <p className="rounded-2xl bg-emerald-500/20 text-emerald-100 text-center p-3 text-lg font-black">💰 Your pay: {money(guestPay({ stars: result.stars, aed: result.aed }))}</p>
          ) : result.paid !== false && result.net !== undefined ? (
            <MoneyLines net={result.net} lines={[
              { label: "Takings", aed: result.takings ?? 0 },
              { label: "Burnt & binned food", aed: -(result.waste ?? 0) },
              { label: "Walk-out fines", aed: -(result.fines ?? 0) },
              { label: "Stock", aed: -(result.stock ?? 0) },
            ]} />
          ) : <p className="text-center text-xs text-white/60">A practice shift: nothing paid or charged.</p>}
          {result.chest && <p className="rounded-2xl bg-fuchsia-500/25 text-fuchsia-100 text-center p-2 text-sm font-black">🎁 Chest for day {result.chest.level}: {money(result.chest.aed)} and one of each booster!</p>}
          {!result.stars && result.lives !== undefined && <p className="text-center text-sm font-black text-rose-300">💔 You lost a life · {result.lives}/{result.max} left</p>}
          {result.nextDay && <p className="rounded-2xl bg-emerald-500/20 text-emerald-200 text-center p-2 text-sm font-black">Day {day + 1} unlocked{CFG.menu && unlocked(day + 1).length > unlocked(day).length ? `: new dish, ${NAME[unlocked(day + 1).at(-1)!]}!` : "!"}</p>}
          {result.pack && <p className="text-center text-sm font-bold text-cyan-200">📒 You earned a sticker pack.</p>}
          {(() => {
            // What's next (the retention review: give a reason to come back): the next new dish and when.
            const reached = result.nextDay ? day + 1 : day;
            const next = DISHES.filter((d) => CFG.menu[d].from > reached).sort((x, y) => CFG.menu[x].from - CFG.menu[y].from)[0];
            return next ? <p className="text-center text-sm font-bold text-amber-200">🔜 {NAME[next]} unlocks on day {CFG.menu[next].from}{result.paid === false && !demo ? " · tomorrow's shifts are paid again" : ""}</p> : null;
          })()}
          {result.stars > 0 && <p className="text-center text-xs text-white/60">Your ⭐ unlock the café&apos;s story (Story tab).</p>}
          {error && <p className="text-center text-sm font-bold text-rose-300">{error}</p>}
          <button onClick={() => setPhase("menu")} className="w-full h-14 rounded-2xl bg-amber-400 text-amber-950 text-lg font-black">{result.nextDay ? `On to day ${day + 1} ▶` : "Try again ▶"}</button>
          <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Back to the café</button>
        </Panel>
      )}
    </main>
  );
}

/** Development only: karak_end's money rules, in memory. */
function demoEnd(sh: Shift, s: Live, stars: number): Result {
  const d = lgDemo("karak");
  const takings = sh.paid ? s.coins * PER : 0, cost = sh.paid ? (s.waste + s.fines) * PER : 0;
  const aed = Math.max(0, takings - cost);
  const taken = cost > takings ? Math.min(cost - takings, sh.stock * CFG.money.maxLossX, Math.max(0, d.balance)) : 0;
  d.balance += aed - taken;
  const nextDay = stars >= 1 && sh.day === d.level;
  let chest = null;
  if (nextDay) { d.level++; chest = lgDemoChest(d, "karak", sh.day); }
  if (!stars) lgDemoLoseLife(d);
  return { served: s.served, coins: s.coins, stars, aed, nextDay, pack: false, paidOut: aed > 0, paid: sh.paid, takings, waste: s.waste * PER, fines: s.fines * PER,
    taken, stock: sh.stock, net: aed - taken - sh.stock, chest, lives: d.lives, max: d.max, nextAt: d.nextAt, balance: d.balance };
}

function Panel({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-0 z-[100] bg-black/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-3">
      <div className="w-full sm:max-w-md max-h-[92dvh] overflow-y-auto rounded-[2rem] bg-gradient-to-b from-amber-900 to-stone-950 border border-amber-500/30 p-5 space-y-3 shadow-2xl">{children}</div>
    </div>
  );
}

function Stat({ k, v }: { k: string; v: string }) {
  return <div className="rounded-2xl bg-white/10 p-2"><p className="text-xl font-black">{v}</p><p className="text-[11px] text-white/60">{k}</p></div>;
}

function MenuToday({ day }: { day: number }) {
  return (
    <div className="flex flex-wrap justify-center gap-1.5">
      {DISHES.map((d) => (
        <span key={d} className={`rounded-full px-2.5 py-1 text-xs font-black ${CFG.menu[d].from <= day ? (CFG.menu[d].from === day && day > 1 ? "bg-emerald-400 text-emerald-950" : "bg-white/15") : "bg-white/5 text-white/30"}`}>
          {CFG.menu[d].icon} {CFG.menu[d].name}{CFG.menu[d].from === day && day > 1 ? " · NEW" : CFG.menu[d].from > day ? ` · day ${CFG.menu[d].from}` : ` · ${CFG.menu[d].coins}`}
        </span>
      ))}
    </div>
  );
}

function Upgrades({ state, onBought }: { state: RushState; onBought: () => void }) {
  const money = useMoney();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <section className="rounded-2xl bg-white/5 p-3 space-y-2">
      <p className="text-sm font-black">Upgrade your café · you have {money(state.balance)}</p>
      {CFG.upgrades.map((u) => {
        const l = lvl(state.upgrades, u.id), cost = u.costs[l];
        return (
          <div key={u.id} className="flex items-center gap-2">
            <span className="text-2xl">{u.icon}</span>
            <span className="flex-1 min-w-0"><span className="block text-sm font-black">{u.name} {u.costs.length > 1 ? `· level ${l}/${u.costs.length}` : l ? "· yours" : ""}</span><span className="block text-[11px] text-white/50">{u.about}</span></span>
            {cost !== undefined ? (
              <button disabled={state.balance < cost} onClick={async () => {
                const { error } = await supabase().rpc("karak_upgrade", { p_id: u.id });
                setMsg(error ? (/not_enough/.test(error.message) ? "Not enough money." : "Couldn't buy it.") : `${u.name} upgraded!`);
                if (!error) { gameAudio.playCoinSound(); emitGems(); onBought(); }
              }} className="h-9 px-3 rounded-xl bg-amber-400 text-amber-950 text-xs font-black disabled:opacity-40">{money(cost)}</button>
            ) : <span className="text-xs font-black text-emerald-300">Max</span>}
          </div>
        );
      })}
      {msg && <p className="text-xs text-white/70">{msg}</p>}
    </section>
  );
}
