"use client";

// The sticker album (engagement Phase 3, M-3…M-5): 20 sets of 9 Dubai Life stickers. Packs are earned only by playing
// (each day's login, weekly quests, every few café orders, helping a friend) and never sold (G-2). Finishing a set pays
// Gems and AED; finishing the album, a Legendary frame. Spares (2 or more) can be sent to friends; ask for a missing one
// on WhatsApp. Gold (5-star) stickers move only on gold trade weekends.

import { useMoney } from "@/lib/money";
import { sendPushNotification } from "@/lib/push/client";
import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Send } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { openWhatsApp } from "@/lib/bigMissions";
import { SITE } from "@/lib/site";
import { loadFriends, type Friend } from "@/lib/gems";
import { ALBUM, STICKERS, friendsWithSpare, loadAlbum, openPack, seenStickers, sendSticker, type MyAlbum } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";

const STARS = (n: number) => "★".repeat(n);

export default function AlbumRoute() {
  return <Suspense fallback={null}><AlbumPage /></Suspense>;
}

function AlbumPage() {
  const money = useMoney();
  const { citizen } = useRequireCitizen();
  const params = useSearchParams();
  const ask = params.get("ask"), asker = params.get("from");
  const [a, setA] = useState<MyAlbum | null>(null);
  const [reveal, setReveal] = useState<Array<{ id: string; stars: number; new: boolean }> | null>(null);
  const [pick, setPick] = useState<string | null>(ask && STICKERS[ask] ? ask : null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => setA((await loadAlbum()).data), []);
  useEffect(() => { if (citizen?.id) { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); } }, [citizen?.id, load]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(null), 3500); return () => clearTimeout(t); }, [note]);
  useEffect(() => { if (a?.received.length) { const t = setTimeout(() => { setNote({ ok: true, text: `New from friends: ${a.received.map((r) => `${STICKERS[r.sticker]?.name} from @${r.from}`).join(", ")}` }); void seenStickers(); }, 0); return () => clearTimeout(t); } }, [a?.received]);

  if (!a) return <Shell><p className="text-center text-white/50 py-20">Opening your album…</p></Shell>;
  const have = (id: string) => a.owned[id] ?? 0;
  const total = ALBUM.sets.reduce((n, s) => n + s.stickers.length, 0);
  const got = Object.keys(a.owned).length;

  const open = async () => {
    const r = await openPack();
    if (r.error || !r.data) { setNote({ ok: false, text: r.error ?? "Couldn't open it." }); return; }
    gameAudio.playCoinSound();
    setReveal(r.data.stickers);
    if (r.data.sets.length) setNote({ ok: true, text: r.data.sets.includes("*") ? "You finished the whole album! 🏆" : `Set complete: ${r.data.sets.map((id) => ALBUM.sets.find((s) => s.id === id)?.name).join(", ")} 🎉` });
    void load();
  };

  return (
    <Shell>
      <header className="flex items-center gap-2">
        <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
        <div className="flex-1">
          <h1 className="text-xl font-black leading-tight">Sticker album</h1>
          <p className="text-[11px] text-white/50">{got} of {total} stickers · {a.sets.filter((s) => s !== "*").length} of {ALBUM.sets.length} sets</p>
        </div>
      </header>

      {asker && ask && STICKERS[ask] && asker !== citizen?.username && (
        <div className="rounded-2xl bg-[#25D366]/15 border border-[#25D366]/40 p-3 text-sm">
          <b>@{asker}</b> needs <b>{STICKERS[ask].name}</b>. {have(ask) >= 2 ? "You have a spare: send it below." : have(ask) === 1 ? "You only have one, so you can't send it yet." : "You don't have it yet."}
        </div>
      )}

      <section className="rounded-3xl bg-gradient-to-br from-cyan-500 to-indigo-700 p-4 flex items-center gap-3 shadow-xl">
        <span className="text-5xl">📒</span>
        <div className="flex-1">
          <p className="font-black">{a.packs} pack{a.packs === 1 ? "" : "s"} to open</p>
          <p className="text-xs text-white/80">Earn packs from your daily login, weekly quests, every {ALBUM.packsFrom.cafeOrdersEvery} café orders and helping friends.</p>
        </div>
        <button onClick={() => void open()} disabled={!a.packs || !a.active} className="h-11 px-4 rounded-2xl bg-white text-indigo-900 font-black disabled:opacity-40">Open</button>
      </section>
      {a.goldOpen && <p className="rounded-2xl bg-amber-400 text-zinc-950 px-4 py-2 text-sm font-black">✨ Gold trade weekend: gold stickers can be sent now!</p>}
      {note && <p role="status" className={`rounded-2xl px-4 py-2 text-sm font-bold ${note.ok ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/15 text-rose-300"}`}>{note.text}</p>}

      {reveal && (
        <div className="rounded-3xl bg-white/[0.07] p-3">
          <p className="text-xs font-black text-white/60 mb-2">From your pack</p>
          <div className="grid grid-cols-4 gap-2">
            {reveal.map((r, k) => <StickerTile key={k} id={r.id} n={1} fresh={r.new} />)}
          </div>
          <button onClick={() => setReveal(null)} className="mt-2 w-full text-xs font-bold text-white/50">Done</button>
        </div>
      )}

      {ALBUM.sets.map((s) => {
        const n = s.stickers.filter((k) => have(k.id) > 0).length;
        const done = a.sets.includes(s.id);
        return (
          <section key={s.id} className={`rounded-3xl p-3 ${done ? "bg-emerald-500/10 ring-1 ring-emerald-400/40" : "bg-white/[0.05]"}`}>
            <div className="flex items-center justify-between mb-2">
              <p className="font-black">{s.icon} {s.name}</p>
              <span className="text-xs font-black text-white/60">{done ? "Complete ✓" : `${n}/9 · +${money(ALBUM.setReward.gems)}`}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {s.stickers.map((k) => <button key={k.id} onClick={() => setPick(k.id)}><StickerTile id={k.id} n={have(k.id)} /></button>)}
            </div>
          </section>
        );
      })}
      <p className="text-[11px] text-white/40 text-center">Finish every set for the {money(ALBUM.albumReward.gems)} album reward and a Legendary frame. Packs are never sold.</p>

      {pick && <StickerSheet id={pick} n={have(pick)} album={a} username={citizen?.username ?? ""} asker={pick === ask ? asker : null}
        onClose={() => setPick(null)} onSent={(t) => { setNote({ ok: true, text: t }); setPick(null); void load(); }} onError={(t) => setNote({ ok: false, text: t })} />}
    </Shell>
  );
}

function StickerTile({ id, n, fresh = false }: { id: string; n: number; fresh?: boolean }) {
  const k = STICKERS[id];
  const set = ALBUM.sets.find((s) => s.id === k?.set);
  const gold = k?.stars === 5;
  return (
    <span className={`relative block rounded-2xl aspect-[3/4] p-1.5 text-center flex flex-col items-center justify-center gap-0.5 ${n ? (gold ? "bg-gradient-to-b from-amber-200 to-amber-500 text-amber-950" : "bg-white text-zinc-900") : "bg-white/5 text-white/30 border border-dashed border-white/15"}`}>
      <span className={`text-2xl ${n ? "" : "grayscale opacity-40"}`}>{set?.icon}</span>
      <span className="text-[10px] font-black leading-tight">{n ? k?.name : "?"}</span>
      <span className={`text-[9px] ${gold ? "text-amber-900" : "text-amber-500"}`}>{STARS(k?.stars ?? 1)}</span>
      {n > 1 && <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-fuchsia-600 text-white text-[10px] font-black flex items-center justify-center">×{n}</span>}
      {fresh && <span className="absolute -top-1.5 -left-1.5 rounded-full bg-emerald-500 text-white text-[9px] font-black px-1.5 py-0.5">NEW</span>}
    </span>
  );
}

function StickerSheet({ id, n, album, username, asker, onClose, onSent, onError }: {
  id: string; n: number; album: MyAlbum; username: string; asker: string | null; onClose: () => void; onSent: (t: string) => void; onError: (t: string) => void;
}) {
  const k = STICKERS[id];
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [spare, setSpare] = useState<Array<{ id: string; username: string }> | null>(null);
  useEffect(() => {
    if (n >= 2) void loadFriends().then(setFriends);
    if (n === 0) void friendsWithSpare(id).then((r) => setSpare(r.data ?? []));
  }, [id, n]);
  const gold = k.stars === 5;
  const send = async (to: Friend) => {
    const r = await sendSticker(to.id, id);
    if (r.error) onError(r.error); else {
      gameAudio.playCoinSound();
      void sendPushNotification(to.id, { title: "📒 A sticker for your album!", body: `@${username} sent you ${k.name}.`, url: "/album", tag: `eng-sticker-${id}` });
      onSent(`Sent ${k.name} to @${to.username} 📨`);
    }
  };
  const ask = () => openWhatsApp(`Can you send me the "${k.name}" sticker for my Dubai Life album? 📒 If you have a spare, tap here: ${SITE.url}/album?ask=${id}&from=${encodeURIComponent(username)}\nNot playing yet? Join here and start your own album:`, username);
  return (
    <div className="fixed inset-0 z-[260] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={k.name}>
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden />
      <div className="relative w-full sm:max-w-md rounded-t-[2rem] sm:rounded-[2rem] bg-zinc-900 text-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3">
        <div className="w-28 mx-auto"><StickerTile id={id} n={Math.max(n, 1)} /></div>
        <h2 className="text-center text-xl font-black">{k.name}</h2>
        <p className="text-center text-sm text-white/60">{STARS(k.stars)} · {n ? `You have ${n}` : "You don't have it yet"}{gold ? " · Gold: trade only on gold weekends" : ""}</p>
        {n >= 2 ? (
          <div>
            <p className="text-xs font-black text-white/60 mb-1">Send a spare to a friend {gold && !album.goldOpen ? "(gold weekends only)" : `(${ALBUM.sendsPerDay - album.sentToday} left today)`}</p>
            {!friends ? <p className="text-xs text-white/40">Loading friends…</p> : !friends.length ? <p className="text-xs text-white/40">Add friends to trade stickers.</p> : (
              <div className="max-h-56 overflow-y-auto space-y-1">
                {[...friends].sort((x, y) => (x.username === asker ? -1 : y.username === asker ? 1 : 0)).map((f) => (
                  <button key={f.id} onClick={() => void send(f)} disabled={gold && !album.goldOpen}
                    className={`w-full flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-40 ${f.username === asker ? "bg-[#25D366]/25" : "bg-white/5"}`}>
                    <span className="flex-1 text-left">@{f.username}{f.username === asker ? " · asked for it" : ""}</span><Send className="w-4 h-4" />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : n === 0 ? (
          <div className="space-y-2">
            {spare && spare.length > 0 && <p className="text-xs text-white/70">Friends with a spare: {spare.map((s) => `@${s.username}`).join(", ")}</p>}
            <button onClick={ask} className="w-full h-12 rounded-2xl bg-[#25D366] font-black">Ask friends on WhatsApp</button>
          </div>
        ) : <p className="text-center text-xs text-white/50">Get a second one to send it to a friend.</p>}
        <button onClick={onClose} className="w-full text-sm font-bold text-white/50">Close</button>
      </div>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="absolute top-0 inset-x-0 h-64 bg-gradient-to-b from-cyan-500/20 to-transparent pointer-events-none" />
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">{children}</div>
      <BottomNav />
    </main>
  );
}
