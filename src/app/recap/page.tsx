"use client";

// The season recap (F-14): what you did this season, in one card to share on WhatsApp (with your invite link).

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { useRequireCitizen } from "@/lib/citizenStore";
import { BottomNav } from "@/components/layout/BottomNav";
import { openWhatsApp } from "@/lib/bigMissions";
import { SEASONS, seasonById } from "@/lib/seasons";
import { loadRecap, type Recap } from "@/lib/playloops";

export default function RecapRoute() {
  return <Suspense fallback={null}><RecapPage /></Suspense>;
}

function RecapPage() {
  const { citizen } = useRequireCitizen();
  const params = useSearchParams();
  const id = params.get("season") ?? SEASONS.seasons[0].id;
  const season = seasonById(id);
  const [r, setR] = useState<Recap | null>(null);
  useEffect(() => { if (citizen?.id) void loadRecap(id).then((x) => setR(x.data)); }, [citizen?.id, id]);
  const lines: Array<[string, number, string]> = r ? [
    ["✨", r.xp, "season XP"], ["🔥", r.logins, "days logged in"], ["✅", r.quests, "weekly quests"], ["☕", r.cafe, "café orders"],
    ["🎉", r.parties, "parties thrown"], ["✈️", r.flights, "flights"], ["🎮", r.games, "games played"], ["🤝", r.friends, "new friends"],
    ["🎁", r.gifts, "gifts sent"], ["🥧", r.crashes, "parties crashed"], ["📒", r.stickers, "stickers collected"],
  ] : [];
  const shown = lines.filter(([, n]) => n > 0);
  return (
    <main className="relative min-h-[100dvh] bg-zinc-950 text-white pb-28">
      <div className="relative max-w-md mx-auto px-4 pt-5 space-y-4">
        <header className="flex items-center gap-2">
          <Link href="/explore" className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Back to the map"><ArrowLeft className="w-4 h-4" /></Link>
          <h1 className="text-xl font-black flex-1">Your season</h1>
        </header>
        <div className="flex gap-1.5">{SEASONS.seasons.map((s) => <Link key={s.id} href={`/recap?season=${s.id}`} className={`h-8 px-3 rounded-full text-xs font-black flex items-center ${s.id === id ? "bg-white text-zinc-950" : "bg-white/10"}`}>{s.name.split("·")[0].trim()}</Link>)}</div>
        <section className="rounded-[2rem] p-6 text-center space-y-4 shadow-2xl" style={{ background: `linear-gradient(160deg, ${season?.accent ?? "#f59e0b"}, #1e1b4b)` }}>
          <p className="text-xs font-black uppercase tracking-[0.25em] text-white/70">{season?.name}</p>
          <p className="text-3xl font-black">@{citizen?.username}</p>
          {!r ? <p className="text-white/60">Adding it up…</p> : shown.length === 0 ? <p className="text-white/80">Nothing yet this season. Play a little and come back!</p> : (
            <div className="grid grid-cols-2 gap-2 text-left">
              {shown.map(([icon, n, label]) => (
                <div key={label} className="rounded-2xl bg-white/15 p-3"><p className="text-2xl font-black">{icon} {n.toLocaleString()}</p><p className="text-xs font-bold text-white/80">{label}</p></div>
              ))}
            </div>
          )}
          {r?.premium && <p className="text-sm font-black">🎟️ Premium pass holder · {r.rewards} rewards collected</p>}
        </section>
        {r && shown.length > 0 && (
          <button onClick={() => openWhatsApp(`My ${season?.name ?? "season"} in Dubai Life: ${shown.slice(0, 5).map(([icon, n, label]) => `${icon} ${n.toLocaleString()} ${label}`).join(", ")}. Beat that! 🌴`, citizen?.username ?? "")}
            className="w-full h-12 rounded-2xl bg-[#25D366] font-black">Share on WhatsApp</button>
        )}
      </div>
      <BottomNav />
    </main>
  );
}
