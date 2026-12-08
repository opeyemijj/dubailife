"use client";

// The Store (engagement Phase 1, S-1…S-8, R-1/R-2): today's shop (6 rotating items, new each game day), items you can
// always buy, game money packs and the starter pack through the usual checkout, the monthly spending limit, and this
// week's quests. One money: game AED (shown in the local currency in Doha). Prices and what you own come from the server
// (store_state); game money is virtual and
// can't be cashed out (G-4). Nothing here is random (G-1).

import { sendPushNotification } from "@/lib/push/client";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Check, Coins, Gift, Heart, Lock } from "lucide-react";
import { useMoney } from "@/lib/money";
import { supabase } from "@/lib/supabase/client";
import { commerceError, useSettings } from "@/lib/commerce";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { Checkout } from "@/components/commerce/Checkout";
import { presetFor, rosterThumb } from "@/components/avatar/roster";
import {
  ITEMS, KIND_ICON, KIND_LABEL, QUEST_INFO, RARITY, STARTER, buyItem, claimWeeklyQuest, itemById, loadStore,
  giftItem, loadFriends, registerItems, loadWeeklyQuests, orderStarter, tagStyle, timeLeft, toggleWish, wear, type Friend, type StoreItem, type StoreState, type WeeklyQuest,
} from "@/lib/gems";
import { gameAudio } from "@/utils/gameAudio";
import { openWhatsApp } from "@/lib/bigMissions";
import { LADDER, UGC, claimRung, itemOwners, limitedStats, loadCreator, loadDesigns, loadLadder, setCreatorCode, submitDesign, type Design, type MyCreator } from "@/lib/playloops";

type Tab = "shop" | "gems" | "quests";

export default function StoreRoute() {
  return <Suspense fallback={null}><StorePage /></Suspense>;
}

function StorePage() {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>((params.get("tab") as Tab) || "shop");
  const [s, setS] = useState<StoreState | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [open, setOpen] = useState<StoreItem | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const load = useCallback(async () => setS(await loadStore()), []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);

  const say = (ok: boolean, text: string) => setNote({ ok, text });

  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-72 bg-gradient-to-b from-fuchsia-500/20 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-6 space-y-5">
        <header className="flex items-center gap-3">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <h1 className="text-2xl font-black flex-1">Store</h1>
          <button onClick={() => setTab("gems")} className="h-10 pl-3 pr-4 rounded-full bg-gradient-to-r from-fuchsia-500 to-violet-600 font-black flex items-center gap-1.5 shadow-lg shadow-fuchsia-900/40">
            <Coins className="w-4 h-4" /> {s ? money(s.gems) : "…"}
          </button>
        </header>

        <nav className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-white/5" aria-label="Store sections">
          {([["shop", "Shop"], ["gems", "Wallet"], ["quests", "Quests"]] as const).map(([id, label]) => (
            <button key={id} onClick={() => { gameAudio.playClickSound(); setTab(id); }} aria-pressed={tab === id}
              className={`h-10 rounded-xl text-sm font-black ${tab === id ? "bg-white text-zinc-950" : "text-white/70"}`}>{label}</button>
          ))}
        </nav>

        {note && <p role="status" className={`rounded-2xl px-4 py-2.5 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}

        {!s ? <p className="text-center text-white/50 py-16">Opening the store…</p>
          : tab === "shop" ? <ShopTab s={s} now={now} onOpen={setOpen} />
          : tab === "gems" ? <BuyAedTab s={s} reload={load} />
          : <QuestsTab now={now} say={say} />}
      </div>

      {open && s && (
        <ItemSheet item={open} s={s} look={citizen?.look} onClose={() => setOpen(null)}
          onDone={(t) => { if (t) say(true, t); void load(); }} onError={(t) => say(false, t)} />
      )}
      <BottomNav />
    </main>
  );
}

// ---------------------------------------------------------------- shop

function ShopTab({ s, now, onOpen }: { s: StoreState; now: number; onOpen: (i: StoreItem) => void }) {
  const today = s.today.map(itemById).filter(Boolean) as StoreItem[];
  const always = ITEMS.filter((i) => i.availability === "always");
  const wished = s.wishlist.map(itemById).filter((i): i is StoreItem => !!i);
  return (
    <div className="space-y-6">
      <section>
        <div className="flex items-end justify-between mb-2">
          <h2 className="font-black text-lg">Today&apos;s shop</h2>
          <span className="text-xs font-bold text-amber-300">New items in {timeLeft(s.nextAt, now)}</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          {today.map((i, n) => <ItemCard key={i.id} item={i} s={s} big={n === 0} onOpen={onOpen} />)}
        </div>
      </section>
      <LimitedDrops s={s} onOpen={onOpen} />
      <Designs s={s} onOpen={onOpen} />
      {wished.length > 0 && (
        <section>
          <h2 className="font-black mb-2 flex items-center gap-1.5"><Heart className="w-4 h-4 text-rose-400" /> Your wish list</h2>
          <p className="text-xs text-white/50 mb-2">Rotating items come back to the shop now and then. They&apos;re marked here when they&apos;re in today.</p>
          <div className="grid grid-cols-2 gap-2.5">{wished.map((i) => <ItemCard key={i.id} item={i} s={s} onOpen={onOpen} />)}</div>
        </section>
      )}
      {(["tag", "title", "frame", "emote", "paint"] as const).map((kind) => (
        <section key={kind}>
          <h2 className="font-black mb-2">{KIND_ICON[kind]} {KIND_LABEL[kind]} · always in stock</h2>
          <div className="grid grid-cols-2 gap-2.5">{always.filter((i) => i.kind === kind).map((i) => <ItemCard key={i.id} item={i} s={s} onOpen={onOpen} />)}</div>
        </section>
      ))}
      <p className="text-[11px] text-white/40 text-center">Everything in the store is for looks: it never changes your wages, visa, points or rankings.</p>
    </div>
  );
}

function Preview({ item, look, size = "md" }: { item: StoreItem; look?: Parameters<typeof presetFor>[0]; size?: "md" | "lg" }) {
  const big = size === "lg";
  if (item.kind === "tag") {
    return <span className={`inline-block rounded-full font-black px-3 ${big ? "py-1.5 text-base" : "py-1 text-sm"} ${item.look?.shine ? "shadow-[0_0_18px_rgba(250,204,21,0.45)]" : ""}`} style={tagStyle(item.id) ?? undefined}>@you</span>;
  }
  if (item.kind === "frame") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={rosterThumb(presetFor(look ?? { gender: "woman" }))} alt="" className={`${big ? "w-24 h-24" : "w-14 h-14"} rounded-full object-cover object-top bg-slate-700`}
        style={{ boxShadow: `0 0 0 ${big ? 5 : 3}px ${item.look?.color}${item.look?.shine ? `, 0 0 20px ${item.look?.color}` : ""}` }} />
    );
  }
  if (item.kind === "emote") {
    return <span className={`${big ? "text-6xl" : "text-4xl"} inline-block animate-bounce`}>{item.look?.fx ?? "✨"}</span>;
  }
  if (item.kind === "paint") {
    return <span className={`block ${big ? "w-24 h-24" : "w-14 h-14"} rounded-full border-2 border-white/30 shadow-inner`} style={{ background: `radial-gradient(circle at 30% 30%, #ffffffaa, ${item.look?.color} 45%, #00000055)` }} />;
  }
  return <span className={`inline-block rounded-xl bg-white/10 px-3 ${big ? "py-2 text-lg" : "py-1.5 text-sm"} font-black text-amber-200`}>🎖️ {item.name}</span>;
}

function ItemCard({ item, s, big = false, onOpen }: { item: StoreItem; s: StoreState; big?: boolean; onOpen: (i: StoreItem) => void }) {
  const money = useMoney();
  const r = RARITY[item.rarity];
  const owned = s.owned.includes(item.id);
  const inShop = ["always", "limited", "ugc"].includes(item.availability) || s.today.includes(item.id);
  const price = item.gems - Math.floor((item.gems * s.discountPct) / 100);
  return (
    <button onClick={() => { gameAudio.playClickSound(); onOpen(item); }}
      className={`relative text-left rounded-3xl p-3 bg-white/[0.06] border-2 flex flex-col gap-2 active:scale-[0.98] transition-transform ${big ? "col-span-2" : ""}`}
      style={{ borderColor: `${r.color}aa`, background: item.rarity === "legendary" ? "linear-gradient(160deg, rgba(217,119,6,0.18), rgba(255,255,255,0.04))" : undefined }}>
      <span className="text-[10px] font-black uppercase tracking-wider" style={{ color: r.color }}>{r.label}</span>
      <span className="min-h-16 flex items-center justify-center"><Preview item={item} /></span>
      <span className="text-sm font-black leading-tight">{item.name}</span>
      {owned ? <span className="text-xs font-black text-emerald-300 flex items-center gap-1"><Check className="w-3.5 h-3.5" /> Owned</span>
        : !inShop ? <span className="text-xs font-bold text-white/40">Not in the shop today</span>
        : <span className="text-xs font-black flex items-center gap-2"><span className="flex items-center gap-1 text-amber-300"><Coins className="w-3.5 h-3.5" />{money(price)}</span></span>}
      {s.wishlist.includes(item.id) && <Heart className="absolute top-3 right-3 w-4 h-4 fill-rose-400 text-rose-400" />}
    </button>
  );
}

function ItemSheet({ item, s, look, onClose, onDone, onError }: {
  item: StoreItem; s: StoreState; look?: Parameters<typeof presetFor>[0]; onClose: () => void; onDone: (t: string | null) => void; onError: (t: string) => void;
}) {
  const money = useMoney();
  const [busy, setBusy] = useState(false);
  const owned = s.owned.includes(item.id);
  const wearing = s.equipped.includes(item.id);
  const canBuy = ["always", "limited", "ugc"].includes(item.availability) || s.today.includes(item.id);
  const price = item.gems - Math.floor((item.gems * s.discountPct) / 100);
  const wearable = ["tag", "title", "frame"].includes(item.kind);
  const r = RARITY[item.rarity];
  const act = async (fn: () => Promise<string | null>, ok: string) => {
    setBusy(true);
    const e = await fn();
    setBusy(false);
    if (e) { onError(e); return; }
    gameAudio.playCoinSound();
    onDone(ok);
    onClose();
  };
  return (
    <div className="fixed inset-0 z-[260] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={item.name}>
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden />
      <div className="relative w-full sm:max-w-md rounded-t-[2rem] sm:rounded-[2rem] bg-zinc-900 text-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4 border-t-4" style={{ borderColor: r.color }}>
        <div className="text-center space-y-3">
          <p className="text-xs font-black uppercase tracking-[0.2em]" style={{ color: r.color }}>{r.label} · {KIND_LABEL[item.kind] ?? item.kind}</p>
          <div className="flex justify-center"><Preview item={item} look={look} size="lg" /></div>
          <h2 className="text-2xl font-black">{item.name}</h2>
          {item.availability === "limited" && <LimitedLine id={item.id} />}
          <p className="text-sm text-white/60">
            {item.kind === "paint" ? "Choose it at any car dealer, or respray your car at the paint shop (Phone → Cars)."
              : item.kind === "emote" ? `Your avatar does a ${item.look?.clip ?? "dance"} with ${item.look?.fx ?? "✨"} over your head, for everyone in the room to see. Use it from the 💃 button in any venue or party.`
              : item.kind === "tag" ? "Your name in this style on your profile, the top lists and Gram."
              : item.kind === "frame" ? "A ring round your picture that other players see."
              : "Shown under your name for everyone to see."}
          </p>
        </div>
        {owned ? (
          wearable ? (
            <button disabled={busy} onClick={() => act(() => wear(item.kind, wearing ? null : item.id), wearing ? "Taken off." : "You're wearing it ✨")}
              className={`w-full h-12 rounded-2xl font-black ${wearing ? "bg-white/10" : "bg-emerald-500 text-zinc-950"}`}>{wearing ? "Take it off" : "Wear it"}</button>
          ) : <p className="text-center font-black text-emerald-300">You own this ✓</p>
        ) : !canBuy ? (
          <p className="text-center text-sm font-bold text-white/50 flex items-center justify-center gap-1.5"><Lock className="w-4 h-4" /> {item.availability === "rotation" ? "Not in today's shop. Add it to your wish list and check back." : "You get this one as a reward."}</p>
        ) : (
          <div className="space-y-2">
            <button disabled={busy || s.gems < price} onClick={() => act(() => buyItem(item.id, "gems"), `${item.name} is yours!`)}
              className="w-full h-12 rounded-2xl bg-gradient-to-r from-fuchsia-500 to-violet-600 font-black flex items-center justify-center gap-2 disabled:opacity-40">
              <Coins className="w-4 h-4" /> Buy for {money(price, true)}
            </button>
            {s.gems < price && <p className="text-xs text-center text-white/50">You have {money(s.gems, true)}. <Link href="/store?tab=gems" onClick={onClose} className="underline text-fuchsia-300">Get more</Link>, or earn it from logins, quests, the café and inviting friends.</p>}
            {item.aed ? (
              <button disabled={busy} onClick={() => act(() => buyItem(item.id, "aed"), `${item.name} is yours!`)}
                className="w-full h-12 rounded-2xl bg-amber-400 text-zinc-950 font-black">Buy for AED {item.aed.toLocaleString()} (game money)</button>
            ) : null}
          </div>
        )}
        {canBuy && item.gems > 0 && <GiftPicker item={item} price={price} gems={s.gems} onDone={(t) => { onDone(t); onClose(); }} onError={onError} />}
        {!owned && (
          <button onClick={async () => { const v = await toggleWish(item.id); if (v !== null) onDone(v ? "Added to your wish list ❤️" : "Taken off your wish list."); onClose(); }}
            className="w-full h-11 rounded-2xl bg-white/5 font-bold text-sm flex items-center justify-center gap-1.5">
            <Heart className={`w-4 h-4 ${s.wishlist.includes(item.id) ? "fill-rose-400 text-rose-400" : ""}`} /> {s.wishlist.includes(item.id) ? "On your wish list" : "Add to wish list"}
          </button>
        )}
        <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Close</button>
      </div>
    </div>
  );
}

/** Send this item to a friend, paid with your game money (F-10). */
function GiftPicker({ item, price, gems, onDone, onError }: { item: StoreItem; price: number; gems: number; onDone: (t: string) => void; onError: (t: string) => void }) {
  const money = useMoney();
  const [open, setOpen] = useState(false);
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [to, setTo] = useState<Friend | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && !friends) void loadFriends().then(setFriends); }, [open, friends]);
  if (!open) return <button onClick={() => setOpen(true)} className="w-full h-11 rounded-2xl bg-white/5 font-bold text-sm flex items-center justify-center gap-1.5"><Gift className="w-4 h-4" /> Send it to a friend</button>;
  return (
    <div className="rounded-2xl bg-white/5 p-3 space-y-2">
      <p className="text-sm font-black">Gift {item.name} · {money(price)}</p>
      {!friends ? <p className="text-xs text-white/50">Loading your friends…</p> : !friends.length ? <p className="text-xs text-white/50">Add friends first: gifts go to friends only.</p> : (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {friends.map((f) => (
            <button key={f.id} onClick={() => setTo(f)} aria-pressed={to?.id === f.id}
              className={`shrink-0 flex flex-col items-center gap-1 rounded-xl p-1.5 w-16 ${to?.id === f.id ? "bg-fuchsia-500/30 ring-2 ring-fuchsia-400" : ""}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={rosterThumb(presetFor(f.look ?? { gender: "woman" }))} alt="" className="w-10 h-10 rounded-full object-cover object-top bg-slate-700" />
              <span className="text-[10px] font-bold truncate w-full text-center">@{f.username}</span>
            </button>
          ))}
        </div>
      )}
      {to && <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 80))} placeholder={`A note for @${to.username} (optional)`} className="w-full h-10 rounded-xl bg-white text-zinc-900 px-3 text-sm outline-none" />}
      <button disabled={!to || busy || gems < price} onClick={async () => { setBusy(true); const e = await giftItem(item.id, to!.id, note); setBusy(false); if (e) onError(e); else { gameAudio.playCoinSound(); void sendPushNotification(to!.id, { title: "🎁 You got a gift!", body: `A friend sent you the ${item.name}${note ? `: “${note}”` : ""}.`, url: "/store", tag: `eng-gift-${item.id}` }); onDone(`Sent to @${to!.username} 🎁`); } }}
        className="w-full h-11 rounded-2xl bg-fuchsia-500 font-black text-sm disabled:opacity-40">{to ? `Send to @${to.username}` : "Choose a friend"}</button>
    </div>
  );
}

// ---------------------------------------------------------------- buying game AED

/** Game AED for real money: the wallet's AED packs, the one-time starter pack, and the monthly spending limit. */
function BuyAedTab({ s, reload }: { s: StoreState; reload: () => void }) {
  const money = useMoney();
  const settings = useSettings();
  const packs = settings?.coin_packages ?? [];
  const [buying, setBuying] = useState<{ kind: "pack"; id: string } | { kind: "starter" } | null>(null);
  const sp = s.spending;
  const used = sp.cap > 0 ? Math.round(((sp.spent + sp.pending) / sp.cap) * 100) : 100;
  const warn = [...(sp.warnPct ?? [])].sort((a, b) => b - a).find((p) => used >= p);
  const pack = buying?.kind === "pack" ? packs.find((p) => p.id === buying.id) : null;
  return (
    <div className="space-y-5">
      <section className="rounded-3xl bg-gradient-to-br from-amber-400 to-amber-600 text-zinc-950 p-5 shadow-xl">
        <p className="text-xs font-black uppercase tracking-wider opacity-70">Your game money</p>
        <p className="mt-1 text-4xl font-black flex items-center gap-2"><Coins className="w-8 h-8" /> {money(s.gems, true)}</p>
        <p className="mt-2 text-xs font-bold opacity-80">Game money for the game: it can&apos;t be cashed out. Earn it free from your daily login, quests, the café, events and inviting friends.</p>
      </section>

      {s.pending.length > 0 && (
        <section className="rounded-2xl bg-amber-400/10 border border-amber-300/30 p-3 text-sm">
          <p className="font-black text-amber-200">Waiting for payment</p>
          {s.pending.map((p) => <p key={p.id} className="text-white/70">{p.purpose === "starter" ? STARTER.name : p.ref} · real AED {Number(p.amount).toFixed(2)}</p>)}
          <p className="text-xs text-white/50 mt-1">It arrives as soon as the payment is confirmed.</p>
        </section>
      )}

      {s.starter && (
        <button onClick={() => setBuying({ kind: "starter" })} className="w-full text-left rounded-3xl p-4 bg-gradient-to-r from-teal-500 to-amber-500 shadow-lg">
          <p className="text-xs font-black uppercase tracking-wider text-white/80">One time only</p>
          <p className="text-xl font-black">{STARTER.name} · real AED {STARTER.priceAed}</p>
          <p className="text-sm font-bold text-white/90">{STARTER.gems > 0 ? `${money(STARTER.gems)} game money + ` : ""}the {itemById(STARTER.items[0])?.name} + the {itemById(STARTER.items[1])?.name}</p>
        </button>
      )}

      {/* Game money isn't sold while coin_purchases is off (the economy review, 2026-12-08): earn it instead. */}
      {settings?.features.coin_purchases !== false && <section className="space-y-2">
        <h2 className="font-black">Buy game money</h2>
        {packs.map((p) => (
          <button key={p.id} onClick={() => setBuying({ kind: "pack", id: p.id })}
            className="w-full flex items-center gap-3 rounded-2xl bg-white/[0.06] border border-white/10 p-3 text-left active:scale-[0.99]">
            <span className="w-11 h-11 rounded-2xl bg-amber-400/20 flex items-center justify-center"><Coins className="w-5 h-5 text-amber-300" /></span>
            <span className="flex-1">
              <span className="block font-black">{money(p.coins + p.bonus)}</span>
              <span className="block text-xs text-white/50">{p.bonus ? `includes ${money(p.bonus)} bonus` : "game money"}{p.tag ? ` · ${p.tag}` : ""}</span>
            </span>
            <span className="font-black text-emerald-300">real AED {p.price_aed}</span>
          </button>
        ))}
        <p className="text-[11px] text-white/40">Paid in real money (AED, including VAT). What you get is shown before you pay: nothing is random. Bought money doesn&apos;t count on the Richest list.</p>
      </section>}

      <CreatorCode />

      <section className="rounded-2xl bg-white/5 p-4 space-y-2">
        <div className="flex justify-between text-sm"><span className="font-black">Your monthly spending limit (real money)</span><span className="font-bold">AED {Number(sp.cap).toLocaleString()}</span></div>
        <div className="h-2 rounded-full bg-white/10 overflow-hidden"><div className={`h-full rounded-full ${warn ? "bg-amber-400" : "bg-emerald-400"}`} style={{ width: `${Math.min(100, used)}%` }} /></div>
        <p className="text-xs text-white/60">AED {(Number(sp.spent) + Number(sp.pending)).toFixed(2)} used this month{warn ? ` · you've used over ${warn}% of your limit` : ""}. To change your limit, contact support.</p>
      </section>

      {buying && (
        <Checkout
          title={buying.kind === "starter" ? STARTER.name : `${money(pack!.coins + pack!.bonus)} game money`}
          amount={buying.kind === "starter" ? STARTER.priceAed : pack?.price_aed ?? 0}
          lines={buying.kind === "starter"
            ? [{ label: "Game money", value: money(STARTER.gems, true) }, { label: "Items", value: STARTER.items.map((i) => itemById(i)?.name).join(", ") }]
            : [{ label: "Game money", value: money(pack!.coins + pack!.bonus, true) }]}
          note="Game money is virtual: it can't be cashed out or transferred outside the game. A refund goes back to your payment method and takes back what's left of this money."
          onConfirm={async () => {
            if (buying.kind === "starter") return orderStarter();
            const { error } = await supabase().rpc("create_coin_payment", { p_package: buying.id });
            return error ? commerceError(error.message) : null;
          }}
          onClose={() => { setBuying(null); reload(); }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- weekly quests

function QuestsTab({ now, say }: { now: number; say: (ok: boolean, t: string) => void }) {
  const money = useMoney();
  const [q, setQ] = useState<{ endsAt: string; quests: WeeklyQuest[] } | null>(null);
  const load = useCallback(async () => setQ(await loadWeeklyQuests()), []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  if (!q) return <p className="text-center text-white/50 py-10">Loading this week&apos;s quests…</p>;
  const done = q.quests.filter((x) => x.claimed).length;
  return (
    <div className="space-y-3">
      <div className="flex items-end justify-between">
        <h2 className="font-black text-lg">This week&apos;s quests</h2>
        <span className="text-xs font-bold text-amber-300">New quests in {timeLeft(q.endsAt, now)}</span>
      </div>
      <InviteLadder say={say} />
      <p className="text-xs text-white/50">{done} of {q.quests.length} done. Each one pays game money and season XP. Daily missions are on the map&apos;s right-hand column.</p>
      {q.quests.map((x) => {
        const info = QUEST_INFO[x.id];
        return (
          <div key={x.id} className={`rounded-2xl p-3 border ${x.claimed ? "bg-emerald-500/10 border-emerald-400/30" : "bg-white/[0.06] border-white/10"}`}>
            <div className="flex items-center gap-3">
              <span className="text-2xl">{info?.icon}</span>
              <span className="flex-1 min-w-0">
                <span className="block font-black text-sm">{info?.label ?? x.id}</span>
                <span className="block text-xs text-white/50">+{money(x.gems)} · +{x.xp} season XP</span>
              </span>
              {x.claimed ? <span className="text-xs font-black text-emerald-300">Done ✓</span>
                : x.done ? <button onClick={async () => { const e = await claimWeeklyQuest(x.id); if (e) say(false, e); else { gameAudio.playCoinSound(); say(true, `+${money(x.gems)}`); void load(); } }}
                    className="h-9 px-3 rounded-full bg-amber-400 text-zinc-950 text-xs font-black animate-pulse">Collect</button>
                : <span className="flex items-center gap-2"><span className="text-xs font-black tabular-nums text-white/60">{x.count}/{x.target}</span>{(info as { href?: string } | undefined)?.href && <Link href={(info as { href: string }).href} className="h-8 px-3 rounded-full bg-white/15 text-xs font-black flex items-center">Go ▶</Link>}</span>}
            </div>
            {!x.claimed && <div className="mt-2 h-1.5 rounded-full bg-white/10 overflow-hidden"><div className="h-full bg-amber-400 rounded-full" style={{ width: `${(x.count / x.target) * 100}%` }} /></div>}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- Phase 5: limited drops, player designs, creator codes, invite ladder

function LimitedLine({ id }: { id: string }) {
  const [st, setSt] = useState<{ supply: number; sold: number } | null>(null);
  const [owners, setOwners] = useState<Array<{ username: string; serial: number | null }> | null>(null);
  useEffect(() => { void limitedStats().then((r) => setSt(r.data?.[id] ?? null)); }, [id]);
  return (
    <div className="text-sm">
      {st && <p className="font-black text-amber-300">{st.sold >= st.supply ? "Sold out" : `${st.supply - st.sold} of ${st.supply} left`} · numbered, never restocked</p>}
      <button onClick={() => void itemOwners(id).then((r) => setOwners(r.data ?? []))} className="text-xs underline text-white/60">Who owns one?</button>
      {owners && <p className="text-xs text-white/60 mt-1">{owners.length ? owners.slice(0, 30).map((o) => `#${o.serial ?? "?"} @${o.username}`).join(" · ") : "Nobody yet: be #1!"}</p>}
    </div>
  );
}

function LimitedDrops({ s, onOpen }: { s: StoreState; onOpen: (i: StoreItem) => void }) {
  const drops = ITEMS.filter((i) => i.availability === "limited");
  if (!drops.length) return null;
  return (
    <section>
      <h2 className="font-black text-lg mb-1">🔥 Limited drops</h2>
      <p className="text-xs text-white/50 mb-2">Numbered, a fixed number made, never restocked. Resell them in the <Link href="/souk" className="underline">Souk</Link>.</p>
      <div className="grid grid-cols-2 gap-2.5">{drops.map((i) => <ItemCard key={i.id} item={i} s={s} onOpen={onOpen} />)}</div>
    </section>
  );
}

function Designs({ s, onOpen }: { s: StoreState; onOpen: (i: StoreItem) => void }) {
  const money = useMoney();
  const [list, setList] = useState<Design[] | null>(null);
  const [name, setName] = useState("");
  const [c1, setC1] = useState("#f472b6"), [c2, setC2] = useState("#38bdf8"), [fg, setFg] = useState("#ffffff");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => { const r = await loadDesigns(); const d = r.data ?? []; registerItems(d.filter((x) => x.status === "approved")); setList(d); }, []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  const approved = (list ?? []).filter((d) => d.status === "approved");
  const mine = (list ?? []).filter((d) => d.mine && d.status !== "approved");
  return (
    <section className="space-y-2">
      <h2 className="font-black text-lg">🎨 Player designs</h2>
      {approved.length > 0 && <div className="grid grid-cols-2 gap-2.5">{approved.map((d) => { const it = itemById(d.id); return it ? <ItemCard key={d.id} item={it} s={s} onOpen={onOpen} /> : null; })}</div>}
      <div className="rounded-2xl bg-white/5 p-3 space-y-2">
        <p className="text-sm font-black">Design your own name tag</p>
        <p className="text-[11px] text-white/50">Once approved it&apos;s sold in the Store for {money(UGC.tagPriceGems)}, and you get {UGC.creatorPct}% of every sale.</p>
        <span className="inline-block rounded-full px-3 py-1 text-sm font-black" style={{ background: `linear-gradient(90deg,${c1},${c2})`, color: fg }}>@you · {name || "your design"}</span>
        <div className="flex gap-2 items-center text-xs">
          <label className="flex items-center gap-1">Left <input type="color" value={c1} onChange={(e) => setC1(e.target.value)} /></label>
          <label className="flex items-center gap-1">Right <input type="color" value={c2} onChange={(e) => setC2(e.target.value)} /></label>
          <label className="flex items-center gap-1">Text <input type="color" value={fg} onChange={(e) => setFg(e.target.value)} /></label>
        </div>
        <input value={name} onChange={(e) => setName(e.target.value.slice(0, UGC.nameMax))} placeholder="Name your design" className="w-full h-10 rounded-xl bg-white text-zinc-900 px-3 text-sm outline-none" />
        <button disabled={name.trim().length < 3} onClick={async () => { const r = await submitDesign(name, c1, c2, fg); setMsg(r.error ?? "Sent for review. We'll add it to the Store once it's approved."); if (!r.error) { setName(""); void load(); } }}
          className="w-full h-10 rounded-xl bg-fuchsia-500 font-black text-sm disabled:opacity-40">Send for review</button>
        {msg && <p className="text-xs text-white/70">{msg}</p>}
        {mine.length > 0 && <p className="text-[11px] text-white/50">Your designs: {mine.map((d) => `${d.name} (${d.status === "pending" ? "waiting for review" : "not approved"})`).join(", ")}</p>}
      </div>
    </section>
  );
}

function CreatorCode() {
  const [c, setC] = useState<MyCreator | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => setC((await loadCreator()).data), []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  if (!c) return null;
  return (
    <section className="rounded-2xl bg-white/5 p-4 space-y-2">
      <p className="font-black text-sm">Support a creator</p>
      {c.supporting ? <p className="text-sm text-white/70">You support <b>@{c.supporting.creator}</b> (code {c.supporting.code}). They get {c.sharePct}% of what you spend, at no extra cost to you.</p> : (
        <>
          <p className="text-xs text-white/50">Got a creator&apos;s code? Enter it once: they get {c.sharePct}% of what you spend, at no extra cost to you.</p>
          <div className="flex gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Creator code" className="flex-1 h-10 rounded-xl bg-white text-zinc-900 px-3 text-sm outline-none" />
            <button disabled={!code.trim()} onClick={async () => { const r = await setCreatorCode(code); setMsg(r.error ?? `You now support @${r.data} 💜`); if (!r.error) void load(); }} className="h-10 px-4 rounded-xl bg-fuchsia-500 font-black text-sm disabled:opacity-40">Use</button>
          </div>
        </>
      )}
      {c.myCodes.length > 0 && <p className="text-xs text-emerald-300">Your code {c.myCodes.join(", ")}: {c.supporters} supporter{c.supporters === 1 ? "" : "s"} · AED {Number(c.earnedAed).toFixed(2)} earned · AED {Number(c.paidAed).toFixed(2)} paid out</p>}
      {msg && <p className="text-xs text-white/70">{msg}</p>}
    </section>
  );
}

function InviteLadder({ say }: { say: (ok: boolean, t: string) => void }) {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const [l, setL] = useState<{ joined: number; claimed: number[] } | null>(null);
  const load = useCallback(async () => setL((await loadLadder()).data), []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  if (!l) return null;
  return (
    <section className="rounded-3xl bg-gradient-to-br from-emerald-600/40 to-emerald-900/40 border border-emerald-400/30 p-3 space-y-2">
      <p className="font-black">👥 Invite ladder · {l.joined} friend{l.joined === 1 ? "" : "s"} joined</p>
      <div className="grid grid-cols-4 gap-1.5">
        {LADDER.map((r) => {
          const got = l.claimed.includes(r.n), ready = l.joined >= r.n;
          return (
            <button key={r.n} disabled={!ready || got} onClick={async () => { const x = await claimRung(r.n); if (x.error) say(false, x.error); else { gameAudio.playCoinSound(); say(true, `+${money(r.gems)} and the ${itemById(r.item)?.name}`); void load(); } }}
              className={`rounded-xl p-1.5 text-center text-[10px] font-black ${got ? "bg-emerald-500/30 text-emerald-200" : ready ? "bg-amber-400 text-zinc-950 animate-pulse" : "bg-white/5 text-white/50"}`}>
              {r.n} friend{r.n > 1 ? "s" : ""}<br />{got ? "✓" : money(r.gems)}<br /><span className="font-bold">{itemById(r.item)?.name}</span>
            </button>
          );
        })}
      </div>
      <button onClick={() => openWhatsApp("Come and live the Dubai life with me! 🌴 Join with my link:", citizen?.username ?? "")} className="w-full h-10 rounded-xl bg-[#25D366] font-black text-sm">Invite friends on WhatsApp</button>
    </section>
  );
}
