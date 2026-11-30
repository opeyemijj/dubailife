"use client";

// The Souk (engagement Phase 5, R-4, R-9). It opens as a market you walk through (src/components/souk3d/SoukWalk.tsx:
// player stalls, merchants to haggle with, hidden lamps); this list view is one tap away. Players resell store items, limited drops and player designs to each other for
// Gems (the game keeps a 30% fee), and swap items with friends. An item must be yours for 24 hours before it can change
// hands; rewards and pass items never do. Gems are virtual and can't be cashed out (G-4).

import { useMoney } from "@/lib/money";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { RARITY, itemById, loadFriends, type Friend } from "@/lib/gems";
import { MARKET, answerTrade, buyListing, cancelListing, friendTradeables, listForSale, loadSouk, offerTrade, type Souk } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";
import { supabase } from "@/lib/supabase/client";
import { SoukWalk, type SoukWorld } from "@/components/souk3d/SoukWalk";

type Tab = "buy" | "sell" | "trade";
const nameOf = (id: string, serial?: number | null) => `${itemById(id)?.name ?? id}${serial ? ` #${serial}` : ""}`;

export default function SoukPage() {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const [s, setS] = useState<Souk | null>(null);
  const [tab, setTab] = useState<Tab>("buy");
  const [view, setView] = useState<"walk" | "list">("walk");
  const [world, setWorld] = useState<SoukWorld | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const say = (ok: boolean, text: string) => setNote({ ok, text });
  const load = useCallback(async () => {
    const [a, b] = await Promise.all([loadSouk(), supabase().rpc("souk_world")]);
    setS(a.data);
    if (b.data) setWorld(b.data as SoukWorld); else if (b.error) setView("list");
  }, []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);
  const act = async (p: Promise<{ error: string | null }>, ok: string) => { const r = await p; if (r.error) say(false, r.error); else { gameAudio.playCoinSound(); say(true, ok); void load(); } };

  if (view === "walk" && s && world) return <SoukWalk souk={s} world={world} onList={() => setView("list")} onSell={() => { setTab("sell"); setView("list"); }} onReload={() => void load()} />;
  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-amber-500/20 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">
        <header className="flex items-center gap-2">
          <Link href="/store" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the Store"><ArrowLeft className="w-4 h-4" /></Link>
          <div className="flex-1"><h1 className="text-xl font-black leading-tight">The Souk</h1><p className="text-[11px] text-white/50">Buy and sell with other players, for game money</p></div>
          {world && <button onClick={() => setView("walk")} className="h-10 px-3 rounded-full bg-amber-400 text-zinc-950 text-xs font-black">🚶 Walk in</button>}
        </header>
        <nav className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-white/5">
          {([["buy", "Buy"], ["sell", "Sell"], ["trade", "Trade"]] as const).map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)} aria-pressed={tab === id} className={`h-9 rounded-xl text-sm font-black ${tab === id ? "bg-white text-zinc-950" : "text-white/70"}`}>
              {label}{id === "trade" && s?.trades.some((t) => t.incoming) ? " •" : ""}
            </button>
          ))}
        </nav>
        {note && <p role="status" className={`rounded-2xl px-4 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}
        {!s ? <p className="text-center text-white/50 py-16">Opening the Souk…</p> : tab === "buy" ? (
          <div className="space-y-2">
            {s.open.filter((l) => !l.mine).length === 0 && <p className="text-sm text-white/50 text-center py-8">Nothing for sale right now. Check back soon, or sell something yourself.</p>}
            {s.open.filter((l) => !l.mine).map((l) => {
              const it = itemById(l.item);
              return (
                <div key={l.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3 border-l-4" style={{ borderColor: it ? RARITY[it.rarity].color : undefined }}>
                  <span className="flex-1 min-w-0"><span className="block font-black text-sm truncate">{nameOf(l.item, l.serial)}</span><span className="text-xs text-white/50">from @{l.seller}</span></span>
                  <button onClick={() => { if (window.confirm(`Buy ${nameOf(l.item, l.serial)} for ${money(l.price, true)}?`)) void act(buyListing(l.id), `${nameOf(l.item, l.serial)} is yours!`); }}
                    className="h-9 px-3 rounded-full bg-amber-400 text-zinc-950 text-xs font-black flex items-center gap-1">{money(l.price)}</button>
                </div>
              );
            })}
            {s.sales.length > 0 && (
              <section className="pt-2">
                <p className="text-xs font-black text-white/60 mb-1">Recent sales</p>
                {s.sales.slice(0, 15).map((x, k) => <p key={k} className="text-xs text-white/50">{nameOf(x.item, x.serial)} · {money(x.price)}</p>)}
              </section>
            )}
          </div>
        ) : tab === "sell" ? (
          <SellTab s={s} act={act} />
        ) : (
          <TradeTab s={s} act={act} />
        )}
      </div>
      <BottomNav />
    </main>
  );
}

function SellTab({ s, act }: { s: Souk; act: (p: Promise<{ error: string | null }>, ok: string) => void }) {
  const [price, setPrice] = useState<Record<string, string>>({});
  return (
    <div className="space-y-2">
      <p className="text-xs text-white/50">Set a price in AED. When it sells you get the price less the Souk&apos;s {MARKET.feePct}% fee. Items must be yours for {MARKET.holdHours} hours first.</p>
      {s.mine.length === 0 && <p className="text-sm text-white/50 text-center py-6">Nothing to sell yet. Items from the Store, limited drops and player designs can be resold.</p>}
      {s.mine.map((m) => {
        const listing = s.open.find((l) => l.mine && l.item === m.item);
        return (
          <div key={m.item} className="rounded-2xl bg-white/[0.06] p-3 flex items-center gap-2">
            <span className="flex-1 min-w-0 text-sm font-black truncate">{nameOf(m.item, m.serial)}</span>
            {listing ? (
              <>
                <span className="text-xs text-amber-300 font-black">For sale · {listing.price.toLocaleString()}</span>
                <button onClick={() => act(cancelListing(listing.id), "Taken off sale.")} className="text-xs underline text-white/60">Cancel</button>
              </>
            ) : !m.tradeable ? <span className="text-xs text-white/40">Not yet (24h hold)</span> : (
              <>
                <input inputMode="numeric" value={price[m.item] ?? ""} onChange={(e) => setPrice({ ...price, [m.item]: e.target.value.replace(/\D/g, "") })} placeholder="AED" className="w-20 h-9 rounded-xl bg-white text-zinc-900 px-2 text-sm outline-none" />
                <button disabled={!price[m.item]} onClick={() => act(listForSale(m.item, Number(price[m.item])), "Up for sale in the Souk.")} className="h-9 px-3 rounded-xl bg-amber-400 text-zinc-950 text-xs font-black disabled:opacity-40">Sell</button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function TradeTab({ s, act }: { s: Souk; act: (p: Promise<{ error: string | null }>, ok: string) => void }) {
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [friend, setFriend] = useState<Friend | null>(null);
  const [theirs, setTheirs] = useState<Array<{ item: string; serial: number | null }> | null>(null);
  const [want, setWant] = useState<string | null>(null);
  const [give, setGive] = useState<string | null>(null);
  useEffect(() => { void loadFriends().then(setFriends); }, []);
  useEffect(() => { if (friend) void friendTradeables(friend.id).then((r) => setTheirs(r.data ?? [])); }, [friend]);
  const mine = s.mine.filter((m) => m.tradeable && !m.listed);
  return (
    <div className="space-y-4">
      {s.trades.length > 0 && (
        <section className="space-y-2">
          <p className="font-black text-sm">Offers</p>
          {s.trades.map((t) => (
            <div key={t.id} className="rounded-2xl bg-white/[0.06] p-3 text-sm space-y-2">
              <p>{t.incoming ? <><b>@{t.from}</b> offers <b>{nameOf(t.give)}</b> for your <b>{nameOf(t.want)}</b></> : <>You offered <b>{nameOf(t.give)}</b> to @{t.to} for their <b>{nameOf(t.want)}</b></>}</p>
              <div className="flex gap-2">
                {t.incoming && <button onClick={() => act(answerTrade(t.id, true), "Swapped! 🤝")} className="flex-1 h-9 rounded-xl bg-emerald-500 text-zinc-950 text-xs font-black">Accept</button>}
                <button onClick={() => act(answerTrade(t.id, false), t.incoming ? "Declined." : "Offer cancelled.")} className="flex-1 h-9 rounded-xl bg-white/10 text-xs font-black">{t.incoming ? "Decline" : "Cancel"}</button>
              </div>
            </div>
          ))}
        </section>
      )}
      <section className="rounded-2xl bg-white/5 p-3 space-y-2">
        <p className="font-black text-sm">Offer a swap to a friend</p>
        {!friends ? <p className="text-xs text-white/40">Loading friends…</p> : (
          <select value={friend?.id ?? ""} onChange={(e) => { setFriend(friends.find((f) => f.id === e.target.value) ?? null); setWant(null); setTheirs(null); }} className="w-full h-10 rounded-xl bg-white text-zinc-900 px-3 text-sm">
            <option value="">Choose a friend</option>
            {friends.map((f) => <option key={f.id} value={f.id}>@{f.username}</option>)}
          </select>
        )}
        {friend && theirs && (
          <>
            <p className="text-xs text-white/60">You want from @{friend.username}:</p>
            {theirs.length === 0 ? <p className="text-xs text-white/40">They have nothing that can be traded yet.</p> : (
              <div className="flex flex-wrap gap-1.5">{theirs.map((x) => <button key={x.item} onClick={() => setWant(x.item)} aria-pressed={want === x.item} className={`text-xs font-bold px-3 py-1.5 rounded-full ${want === x.item ? "bg-amber-400 text-zinc-950" : "bg-white/10"}`}>{nameOf(x.item, x.serial)}</button>)}</div>
            )}
            <p className="text-xs text-white/60">You give:</p>
            {mine.length === 0 ? <p className="text-xs text-white/40">You have nothing that can be traded yet.</p> : (
              <div className="flex flex-wrap gap-1.5">{mine.map((x) => <button key={x.item} onClick={() => setGive(x.item)} aria-pressed={give === x.item} className={`text-xs font-bold px-3 py-1.5 rounded-full ${give === x.item ? "bg-emerald-400 text-zinc-950" : "bg-white/10"}`}>{nameOf(x.item, x.serial)}</button>)}</div>
            )}
            <button disabled={!want || !give} onClick={() => act(offerTrade(friend.id, give!, want!), `Offer sent to @${friend.username}.`)} className="w-full h-10 rounded-xl bg-amber-400 text-zinc-950 font-black text-sm disabled:opacity-40">Send the offer</button>
          </>
        )}
      </section>
    </div>
  );
}
