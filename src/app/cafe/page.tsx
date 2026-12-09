"use client";

// The karak café (engagement Phase 3, GH-1…GH-10): a merge-2 board. Tap a generator (one energy) for an item, tap two of
// the same to merge them into the next one, serve customers' orders for AED, stars and season XP. Stars unlock the story
// (Karak House, its manager Uncle Omar and the Marina's gossip) and renovate the café. Energy, orders and rewards are the server's; the board
// is saved as you play.

import { useMoney } from "@/lib/money";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FirstShiftNext } from "@/components/onboarding/FirstShiftNext";
import { ArrowLeft, Star, Zap } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { Checkout } from "@/components/commerce/Checkout";
import { openWhatsApp } from "@/lib/bigMissions";
import { SITE } from "@/lib/site";
import {
  CAFE, CHAINS, ENERGY, HELP, MAX_LEVEL, STORY, askForEnergy, cafeBuy, cafeRenovate, cafeSave, cafeScene, cafeServe, cafeTap,
  giveHelp, helpInfo, itemIcon, itemName, loadCafe, newBoard, orderPiggy, type Board, type Cell, type Chain, type MyCafe, type Order,
} from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";
import { CafeExtras } from "@/components/engagement/CafeExtras";
import { KarakRush } from "@/components/counter/KarakRush";

type Tab = "board" | "story" | "renovate";
// Used only in tap handlers and effects (item drops, bubbles, recharge times).
const roll = () => Math.random();
const clock = () => Date.now();
const SCENES = STORY.chapters.flatMap((c) => c.scenes.map((s, i) => ({ ...s, chapter: c, index: i })));
const CAST = STORY.cast as Record<string, { name: string; icon: string; about?: string }>;

export default function CafeRoute() {
  return <Suspense fallback={null}><CafePage /></Suspense>;
}

function CafePage() {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const params = useSearchParams();
  const [firstDone, setFirstDone] = useState(false);
  const helpId = Number(params.get("help")) || null;
  const [cafe, setCafe] = useState<MyCafe | null>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [energy, setEnergy] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [tab, setTab] = useState<Tab>("board");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [now, setNow] = useState(() => clock());
  const [piggyBuy, setPiggyBuy] = useState(false);
  const [rush, setRush] = useState(params.get("play") === "1");
  const taps = useRef(0);
  const flushT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);

  const say = (ok: boolean, text: string) => setNote({ ok, text });
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3200); return () => clearTimeout(t); }, [note]);
  useEffect(() => { const t = setInterval(() => setNow(clock()), 1000); return () => clearInterval(t); }, []);

  const load = useCallback(async () => {
    const r = await loadCafe();
    if (!r.data) return;
    setCafe(r.data);
    setEnergy(r.data.energy);
    setBoard((b) => b ?? (r.data!.board?.cells?.length === CAFE.board.cols * CAFE.board.rows ? r.data!.board! : newBoard()));
  }, []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);

  // Save the board a moment after it changes.
  useEffect(() => {
    if (!board || !cafe) return;
    if (saveT.current) clearTimeout(saveT.current);
    saveT.current = setTimeout(() => void cafeSave(board), 1500);
  }, [board, cafe]);

  // Bubbles that weren't bought pop into a smaller item.
  useEffect(() => {
    if (!board || !board.cells.some((c) => c?.k === "bubble" && c.until < now)) return;
    const t = setTimeout(() => setBoard((b) => b && ({ ...b, cells: b.cells.map((c) => (c?.k === "bubble" && c.until < clock() ? { k: "item", chain: c.chain, level: Math.max(1, c.level - 2) } : c)) })), 0);
    return () => clearTimeout(t);
  }, [board, now]);

  /** Sends the taps not yet counted on the server; resolves once they are. */
  const flush = useCallback(async () => {
    const n = taps.current;
    if (!n) return;
    taps.current = 0;
    const r = await cafeTap(n);
    if (r.data !== null) setEnergy(Math.max(0, r.data - taps.current));
    else if (r.error) { say(false, r.error); void load(); }
  }, [load]);

  const cols = CAFE.board.cols;
  const nearestEmpty = (cells: Cell[], from: number) => {
    let best = -1, bestD = Infinity;
    cells.forEach((c, i) => { if (c) return; const d = Math.abs((i % cols) - (from % cols)) + Math.abs(Math.floor(i / cols) - Math.floor(from / cols)); if (d < bestD) { bestD = d; best = i; } });
    return best;
  };

  const tapGenerator = (i: number) => {
    if (!board) return;
    const g = board.cells[i];
    if (g?.k !== "gen") return;
    if (g.readyAt > now) { void skipRecharge(i); return; }
    if (energy <= 0) { say(false, "Out of energy. Ask friends for some, or wait for it to refill."); return; }
    const spot = nearestEmpty(board.cells, i);
    if (spot < 0) { say(false, "The board is full: merge or serve something first."); return; }
    gameAudio.playClickSound();
    const cells = [...board.cells];
    cells[spot] = { k: "item", chain: g.chain, level: roll() < 0.1 ? 2 : 1 };
    const charges = g.charges - 1;
    cells[i] = { ...g, charges: charges > 0 ? charges : CAFE.generatorCharges, readyAt: charges > 0 ? 0 : clock() + CAFE.rechargeMinutes * 60_000 };
    setBoard({ ...board, cells });
    setEnergy((e) => e - 1);
    taps.current += 1;
    if (flushT.current) clearTimeout(flushT.current);
    flushT.current = setTimeout(() => void flush(), 1200);
  };

  const skipRecharge = async (i: number) => {
    const g = board?.cells[i];
    if (g?.k !== "gen") return;
    const mins = Math.max(1, Math.ceil((g.readyAt - clock()) / 60_000));
    const price = Math.ceil(mins / 10) * CAFE.skipGemsPer10Min;
    if (!window.confirm(`The ${CAFE.chains[g.chain].generator.toLowerCase()} is recharging (${mins} min). Skip it for ${money(price)}?`)) return;
    const r = await cafeBuy("skip", mins);
    if (r.error) return say(false, r.error);
    setBoard((b) => b && ({ ...b, cells: b.cells.map((c, j) => (j === i && c?.k === "gen" ? { ...c, readyAt: 0, charges: CAFE.generatorCharges } : c)) }));
    say(true, "Ready again ⚡");
  };

  const tapCell = async (i: number) => {
    if (!board) return;
    const c = board.cells[i];
    if (c?.k === "gen") return tapGenerator(i);
    if (c?.k === "bubble") {
      const price = c.level * CAFE.bubble.gemsPerLevel;
      if (!window.confirm(`${itemName(c.chain, c.level)} in a bubble: keep it for ${money(price)}? (It pops in ${Math.max(0, Math.ceil((c.until - now) / 1000))}s.)`)) return;
      const r = await cafeBuy("bubble", c.level);
      if (r.error) return say(false, r.error);
      setBoard((b) => b && ({ ...b, cells: b.cells.map((x, j) => (j === i && x?.k === "bubble" ? { k: "item", chain: x.chain, level: x.level } : x)) }));
      gameAudio.playCoinSound();
      return;
    }
    if (sel === null) { if (c?.k === "item") setSel(i); return; }
    if (sel === i) { setSel(null); return; }
    const a = board.cells[sel];
    if (a?.k !== "item") { setSel(null); return; }
    const cells = [...board.cells];
    if (!c) { cells[i] = a; cells[sel] = null; setBoard({ ...board, cells }); setSel(null); return; }
    if (c.k === "item" && c.chain === a.chain && c.level === a.level && a.level < MAX_LEVEL) {
      const level = a.level + 1;
      cells[i] = { k: "item", chain: a.chain, level };
      cells[sel] = null;
      // Now and then a high merge drops a bubble: buy it for Gems before it pops (the price is shown first).
      if (level >= CAFE.bubble.fromLevel && roll() < 0.08) {
        const spot = nearestEmpty(cells, i);
        if (spot >= 0) cells[spot] = { k: "bubble", chain: a.chain, level, until: clock() + 60_000 };
      }
      const seen = { ...board.seen, [a.chain]: Math.max(board.seen[a.chain] ?? 1, level) };
      setBoard({ ...board, cells, seen });
      setSel(null);
      gameAudio.playCoinSound();
      if (level > (board.seen[a.chain] ?? 1)) say(true, `New: ${itemName(a.chain, level)} ${itemIcon(a.chain, level)}`);
      return;
    }
    setSel(c.k === "item" ? i : null);
  };

  const storeSelected = () => {
    if (!board || sel === null || !cafe) return;
    const a = board.cells[sel];
    if (a?.k !== "item") return;
    if (board.store.length >= cafe.slots) { say(false, `Storage is full (${cafe.slots} slots).`); return; }
    const cells = [...board.cells]; cells[sel] = null;
    setBoard({ ...board, cells, store: [...board.store, { chain: a.chain, level: a.level }] });
    setSel(null);
  };
  const unstore = (k: number) => {
    if (!board) return;
    const spot = board.cells.findIndex((c) => !c);
    if (spot < 0) { say(false, "No room on the board."); return; }
    const cells = [...board.cells]; cells[spot] = { k: "item", ...board.store[k] };
    setBoard({ ...board, cells, store: board.store.filter((_, j) => j !== k) });
  };

  /** Where the items for an order are (board cells first, then storage), or null if something's missing. */
  const findFor = (o: Order) => {
    if (!board) return null;
    const used = new Set<number>(), usedStore = new Set<number>();
    for (const it of o.items) {
      const i = board.cells.findIndex((c, j) => !used.has(j) && c?.k === "item" && c.chain === it.chain && c.level === it.level);
      if (i >= 0) { used.add(i); continue; }
      const s = board.store.findIndex((c, j) => !usedStore.has(j) && c.chain === it.chain && c.level === it.level);
      if (s >= 0) { usedStore.add(s); continue; }
      return null;
    }
    return { used, usedStore };
  };

  const serve = async (o: Order) => {
    const f = findFor(o);
    if (!f || !board) return;
    const before = board;
    setBoard({ ...board, cells: board.cells.map((c, j) => (f.used.has(j) ? null : c)), store: board.store.filter((_, j) => !f.usedStore.has(j)) });
    // The server checks the energy spent, so the taps go first.
    if (flushT.current) clearTimeout(flushT.current);
    await flush();
    const r = await cafeServe(o.n);
    if (r.error || !r.data) { setBoard(before); say(false, r.error ?? "Couldn't serve it."); return; }
    gameAudio.playCoinSound();
    setCafe((c) => c && ({ ...c, orders: r.data!.orders, stars: c.stars + r.data!.stars, piggy: r.data!.piggy, ordersDone: c.ordersDone + 1 }));
    say(true, `+AED ${r.data.aed.toLocaleString()} · +${r.data.stars} ⭐${r.data.pack ? " · a sticker pack! 📒" : ""}`);
  };

  const ask = async () => {
    const r = await askForEnergy();
    if (r.error || !r.data) return say(false, r.error ?? "Couldn't ask.");
    openWhatsApp(`I'm out of energy at my karak café in Dubai Life ☕ Tap to send me ${HELP.energyPerHelp} (you get paid for helping): ${SITE.url}/cafe?help=${r.data}\nNot playing yet? Join here:`, citizen?.username ?? "");
  };

  const energyLeft = useMemo(() => {
    if (!cafe?.energyAt || energy >= ENERGY.cap) return null;
    const ms = ENERGY.regenMinutes * 60_000;
    return Math.max(0, ms - ((now - Date.parse(cafe.energyAt)) % ms));
  }, [cafe?.energyAt, energy, now]);

  if (!cafe || !board) return <Shell><p className="text-center text-white/50 py-20">Opening the café…</p></Shell>;
  const selItem = sel !== null ? board.cells[sel] : null;

  return (
    <Shell>
      <header className="flex items-center gap-2">
        <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
        <h1 className="text-xl font-black flex-1">Karak House</h1>
        <span className="h-9 px-3 rounded-full bg-amber-400/20 text-amber-200 font-black text-sm flex items-center gap-1"><Star className="w-4 h-4" />{cafe.stars}</span>
        <span className="h-9 px-3 rounded-full bg-sky-400/20 text-sky-200 font-black text-sm flex items-center gap-1" title={energyLeft !== null ? `+1 in ${Math.ceil(energyLeft / 1000)}s` : "Full"}>
          <Zap className="w-4 h-4" />{energy}<span className="text-[10px] text-sky-300/70">/{ENERGY.cap}</span>
        </span>
      </header>

      {helpId && <HelpBanner id={helpId} say={say} />}

      {/* The main game: Karak Rush in 3D. */}
      <button onClick={() => { gameAudio.playConfirmSound(); setRush(true); }}
        className="w-full rounded-3xl p-4 text-left bg-gradient-to-br from-amber-400 via-orange-500 to-rose-600 shadow-xl shadow-orange-900/40 active:scale-[0.99] transition-transform">
        <p className="text-xs font-black uppercase tracking-widest text-white/80">Play in 3D</p>
        <p className="text-2xl font-black">☕ Karak Rush</p>
        <p className="text-sm font-bold text-white/90">Run the counter: brew, bake and serve before your customers lose patience. Tips, combos, a new dish every day.</p>
        <span className="mt-2 inline-block rounded-full bg-white text-orange-700 px-4 py-1.5 text-sm font-black">Open the café ▶</span>
      </button>

      <nav className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-white/5">
        {([["board", "Puzzle"], ["story", "Story"], ["renovate", "Renovate"]] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} aria-pressed={tab === id} className={`h-9 rounded-xl text-sm font-black ${tab === id ? "bg-white text-zinc-950" : "text-white/70"}`}>{label}</button>
        ))}
      </nav>

      {note && <p role="status" className={`rounded-2xl px-4 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}

      {tab === "board" && (
        <>
          {/* Orders */}
          <div className="grid grid-cols-3 gap-2">
            {cafe.orders.map((o) => {
              const ready = !!findFor(o);
              const who = CAST[o.customer];
              return (
                <div key={o.n} className={`rounded-2xl p-2 text-center ${ready ? "bg-emerald-500/20 ring-2 ring-emerald-400" : "bg-white/[0.06]"}`}>
                  <p className="text-xl leading-none">{who?.icon}</p>
                  <p className="text-[10px] font-black text-white/60">{who?.name}</p>
                  <div className="flex justify-center gap-1 my-1">{o.items.map((it, k) => <span key={k} title={itemName(it.chain, it.level)} className="text-xl">{itemIcon(it.chain, it.level)}</span>)}</div>
                  <p className="text-[10px] text-white/50 leading-tight">{o.items.map((it) => itemName(it.chain, it.level)).join(" + ")}</p>
                  <button disabled={!ready} onClick={() => void serve(o)} className="mt-1 w-full h-8 rounded-xl bg-emerald-500 text-zinc-950 text-xs font-black disabled:bg-white/10 disabled:text-white/40">
                    {ready ? "Serve" : `${o.stars}⭐`}
                  </button>
                </div>
              );
            })}
          </div>

          {/* The board */}
          <div className="grid gap-1 p-1.5 rounded-3xl bg-gradient-to-b from-amber-900/40 to-amber-950/60 border border-amber-700/30" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {board.cells.map((c, i) => {
              const recharging = c?.k === "gen" && c.readyAt > now;
              return (
                <button key={i} onClick={() => void tapCell(i)} aria-label={c?.k === "gen" ? CAFE.chains[c.chain].generator : c ? itemName(c.chain, c.level) : "Empty"}
                  className={`relative aspect-square rounded-xl flex items-center justify-center text-[clamp(1rem,5.5vw,1.7rem)] leading-none transition-transform active:scale-90 ${
                    sel === i ? "bg-amber-300/40 ring-2 ring-amber-300" : c?.k === "gen" ? "bg-orange-500/30 ring-1 ring-orange-300/50" : c?.k === "bubble" ? "bg-sky-300/20 ring-2 ring-sky-300 animate-pulse" : c ? "bg-white/10" : "bg-black/20"}`}>
                  {c?.k === "gen" ? <span className={recharging ? "opacity-40" : ""}>{CAFE.chains[c.chain].icons[2]}</span> : c ? itemIcon(c.chain, c.level) : null}
                  {c?.k === "gen" && <span className="absolute bottom-0.5 inset-x-0 text-[8px] font-black text-orange-100">{recharging ? `${Math.ceil((c.readyAt - now) / 60_000)}m` : `⚡${c.charges}`}</span>}
                  {c?.k === "item" && <span className="absolute top-0.5 right-1 text-[8px] font-black text-white/60">{c.level}</span>}
                  {c?.k === "bubble" && <span className="absolute bottom-0.5 inset-x-0 text-[8px] font-black text-sky-100">{money(c.level * CAFE.bubble.gemsPerLevel)}</span>}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <span className="flex-1 text-white/60">{selItem?.k === "item" ? <>Selected: <b className="text-white">{itemName(selItem.chain, selItem.level)}</b>. Tap a matching one to merge, or an empty spot to move it.</> : "Tap a generator for items (1 ⚡ each). Tap two of the same to merge."}</span>
            {selItem?.k === "item" && <button onClick={storeSelected} className="h-8 px-3 rounded-full bg-white/10 font-black">📦 Store</button>}
          </div>

          {/* Storage */}
          <div className="rounded-2xl bg-white/5 p-2">
            <div className="flex items-center justify-between mb-1">
              <p className="text-xs font-black text-white/60">📦 Storage · {board.store.length}/{cafe.slots}</p>
              {cafe.slots < CAFE.maxSlots && <button onClick={async () => { const r = await cafeBuy("slot", 1); if (r.error) say(false, r.error); else { say(true, "Extra slot added"); void load(); } }} className="text-[11px] font-black text-fuchsia-300 flex items-center gap-1">+1 slot · {money(CAFE.slotGems)}</button>}
            </div>
            <div className="flex gap-1.5 flex-wrap">
              {board.store.length === 0 && <p className="text-[11px] text-white/40">Select an item and tap Store to keep it for later.</p>}
              {board.store.map((s, k) => <button key={k} onClick={() => unstore(k)} title={itemName(s.chain, s.level)} className="w-10 h-10 rounded-xl bg-white/10 text-xl">{itemIcon(s.chain, s.level)}</button>)}
            </div>
          </div>

          {/* Energy help and the piggy bank */}
          <div className="grid grid-cols-2 gap-2">
            <button onClick={() => void ask()} className="rounded-2xl bg-[#25D366] text-white p-3 text-left">
              <p className="font-black text-sm">⚡ Ask friends for energy</p>
              <p className="text-[11px] text-white/85">Each friend who taps your link sends you {HELP.energyPerHelp}.</p>
            </button>
            <button onClick={() => cafe.piggy >= CAFE.piggy.minToBreak && !cafe.piggyPending && setPiggyBuy(true)} className="rounded-2xl bg-pink-500/20 border border-pink-300/30 p-3 text-left">
              <p className="font-black text-sm">🐷 Piggy bank · {money(cafe.piggy)}</p>
              <p className="text-[11px] text-white/70">{cafe.piggyPending ? "Waiting for your payment." : cafe.piggy >= CAFE.piggy.minToBreak ? `Break it for AED ${CAFE.piggy.priceAed} and keep them all.` : `Fills ${money(CAFE.piggy.gemsPerOrder)} an order. Break it from ${CAFE.piggy.minToBreak}.`}</p>
            </button>
          </div>

          <CafeExtras say={say} ordersDone={cafe.ordersDone} />
          <Cookbook seen={board.seen} />
        </>
      )}

      {tab === "story" && <StoryTab cafe={cafe} onUnlock={async () => { const r = await cafeScene(); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); void load(); } }} />}
      {tab === "renovate" && <RenovateTab cafe={cafe} onPick={async (step, opt) => { const r = await cafeRenovate(step, opt); if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, "Renovated ✨"); void load(); } }} />}

      {piggyBuy && (
        <Checkout title="Break the piggy bank" amount={CAFE.piggy.priceAed}
          lines={[{ label: "Game money inside", value: money(cafe.piggy, true) }]}
          note="You get exactly the game money shown. It's virtual and can't be cashed out."
          onConfirm={() => orderPiggy()} onClose={() => { setPiggyBuy(false); void load(); }} />
      )}
      {/* A new player's first shift (from /first-job, ?first=1) ends with the call to explore Dubai (or go home). */}
      {rush && <KarakRush reno={cafe.reno} onClose={() => { setRush(false); if (params.get("first") === "1") { setFirstDone(true); return; } void load(); }} />}
      {firstDone && <FirstShiftNext />}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-amber-600/25 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-3 pt-5 space-y-3">{children}</div>
      <BottomNav />
    </main>
  );
}

function HelpBanner({ id, say }: { id: number; say: (ok: boolean, t: string) => void }) {
  const money = useMoney();
  const [info, setInfo] = useState<{ username: string; mine: boolean; helped: boolean; full: boolean; energy: number } | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => { void helpInfo(id).then((r) => setInfo(r.data)); }, [id]);
  if (!info || info.mine) return null;
  if (info.helped || done) return <p className="rounded-2xl bg-emerald-500/15 text-emerald-300 px-4 py-2 text-sm font-bold">You helped @{info.username} ✓</p>;
  if (info.full) return <p className="rounded-2xl bg-white/5 px-4 py-2 text-sm">@{info.username} already got all the help they needed. Thanks!</p>;
  return (
    <div className="rounded-2xl bg-[#25D366]/20 border border-[#25D366]/40 p-3 flex items-center gap-3">
      <p className="flex-1 text-sm font-bold">@{info.username} is out of energy at their café.</p>
      <button onClick={async () => { const r = await giveHelp(id); if (r.error) say(false, r.error); else { setDone(true); say(true, `Sent ${info.energy} ⚡${r.data?.gems ? ` · +${money(r.data.gems)} for you` : ""}`); } }}
        className="h-10 px-4 rounded-full bg-[#25D366] text-white font-black text-sm">Send {info.energy} ⚡</button>
    </div>
  );
}

function Cookbook({ seen }: { seen: Record<string, number> }) {
  return (
    <section className="rounded-2xl bg-white/5 p-3">
      <p className="text-xs font-black text-white/60 mb-2">📖 Cookbook: everything you&apos;ve made</p>
      {CHAINS.map((ch: Chain) => (
        <div key={ch} className="flex items-center gap-1 mb-1">
          <span className="w-16 text-[10px] font-black text-white/50">{CAFE.chains[ch].name}</span>
          {CAFE.chains[ch].icons.map((ic, k) => <span key={k} title={CAFE.chains[ch].items[k]} className={`w-7 h-7 rounded-lg flex items-center justify-center text-base ${k < (seen[ch] ?? 1) ? "bg-white/10" : "bg-black/30 grayscale opacity-30"}`}>{ic}</span>)}
        </div>
      ))}
    </section>
  );
}

function StoryTab({ cafe, onUnlock }: { cafe: MyCafe; onUnlock: () => void }) {
  const next = SCENES[cafe.scene];
  const cost = CAFE.scenes[cafe.scene];
  const [open, setOpen] = useState<number | null>(cafe.scene > 0 ? cafe.scene - 1 : null);
  return (
    <div className="space-y-2">
      <p className="text-xs text-white/50">Serve orders for ⭐ stars, then spend them to find out what happens next in the Marina.</p>
      {SCENES.slice(0, cafe.scene).map((s, i) => (
        <div key={i} className="rounded-2xl bg-white/[0.06]">
          <button onClick={() => setOpen(open === i ? null : i)} className="w-full text-left p-3 flex items-center gap-2">
            <span className="text-[10px] font-black text-amber-300 w-14">Ch {s.chapter.id} · {s.index + 1}</span>
            <span className="flex-1 font-black text-sm">{s.title}</span>
          </button>
          {open === i && (
            <div className="px-3 pb-3 space-y-1.5">
              {s.lines.map(([who, text], k) => (
                <p key={k} className={`text-sm rounded-2xl px-3 py-2 ${who === "you" ? "bg-sky-500/20 ml-8" : "bg-white/10 mr-8"}`}>
                  <b>{CAST[who]?.icon} {CAST[who]?.name}:</b> {text}
                </p>
              ))}
            </div>
          )}
        </div>
      ))}
      {next ? (
        <button onClick={onUnlock} disabled={cafe.stars < cost} className="w-full rounded-2xl bg-amber-400 text-zinc-950 p-3 font-black disabled:opacity-50">
          Next: “{next.title}” · {cost} ⭐ {cafe.stars < cost ? `(you have ${cafe.stars})` : ""}
        </button>
      ) : <p className="text-center text-sm font-bold text-white/60">To be continued… new chapters are coming.</p>}
    </div>
  );
}

function RenovateTab({ cafe, onPick }: { cafe: MyCafe; onPick: (step: string, option: number) => void }) {
  return (
    <div className="space-y-2">
      <div className="rounded-3xl bg-gradient-to-br from-amber-200 to-orange-300 text-amber-950 p-4">
        <p className="text-xs font-black uppercase tracking-wider opacity-70">Your café</p>
        <p className="font-black text-lg">Karak House</p>
        <ul className="mt-1 text-sm space-y-0.5">
          {CAFE.renovation.map((st) => <li key={st.id}><b>{st.name}:</b> {cafe.reno[st.id] !== undefined ? st.options[cafe.reno[st.id]] : <span className="opacity-60">not done yet</span>}</li>)}
        </ul>
      </div>
      {CAFE.renovation.filter((st) => cafe.reno[st.id] === undefined).map((st) => (
        <div key={st.id} className="rounded-2xl bg-white/[0.06] p-3">
          <p className="font-black text-sm mb-2">{st.name} · {st.cost} ⭐</p>
          <div className="grid grid-cols-3 gap-1.5">
            {st.options.map((o, k) => (
              <button key={o} onClick={() => onPick(st.id, k)} disabled={cafe.stars < st.cost} className="rounded-xl bg-white/10 px-2 py-2 text-[11px] font-bold disabled:opacity-40">{o}</button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
