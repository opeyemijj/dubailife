"use client";

// The Play tab: every game and competition in one place (the registry's "play" features, src/lib/features.ts).
// The 3D games first as big cards, then racing and sport, competitions, and the arcade's quick games.

import { useRouter } from "next/navigation";
import Link from "next/link";
import { PLAY_GAMES, PlayCards } from "@/components/engagement/PlaySheet";
import { sectionsOf } from "@/lib/features";
import { goFeature } from "@/lib/featureGo";
import { GAMES } from "@/lib/games/registry";
import { gameAudio } from "@/utils/gameAudio";

export function PlayHub() {
  const router = useRouter();
  // The big cards cover most 3D games; any others (the café puzzle) get a tile under "More games".
  const carded = new Set(PLAY_GAMES.map((g) => g.id));
  const sections = sectionsOf("play").map((s) => (s.title === "3D games" ? { title: "More games", items: s.items.filter((f) => !carded.has(f.id)) } : s)).filter((s) => s.items.length);
  return (
    <div className="relative max-w-md mx-auto px-4 pt-[max(1.25rem,env(safe-area-inset-top))] space-y-5">
      <header>
        <h1 className="text-3xl font-black">🎮 Play</h1>
        <p className="text-sm text-white/60">Games and competitions that pay game AED.</p>
      </header>
      <PlayCards />
      {sections.map((s) => (
        <section key={s.title} className="space-y-2">
          <h2 className="font-black text-lg">{s.title}</h2>
          <div className="grid grid-cols-3 gap-2">
            {s.items.map((f) => (
              <button key={f.id} onClick={() => { gameAudio.playClickSound(); void goFeature(f.go, router.push); }}
                className="rounded-2xl bg-white/[0.07] p-3 flex flex-col items-center gap-1 active:scale-95 transition-transform">
                <span className="text-3xl leading-none">{f.icon}</span>
                <span className="text-xs font-black text-center leading-tight">{f.name}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <section id="arcade" className="space-y-2 scroll-mt-4">
        <h2 className="font-black text-lg">🕹️ Arcade</h2>
        <div className="grid grid-cols-3 gap-2">
          {GAMES.map((g) => (
            <Link key={g.id} href={`/games/${g.id}`} onClick={() => gameAudio.playClickSound()} className="rounded-2xl bg-white/[0.07] p-3 flex flex-col items-center gap-1 active:scale-95 transition-transform">
              <span className="w-11 h-11 rounded-xl flex items-center justify-center text-2xl" style={{ background: g.bg }}>{g.icon}</span>
              <span className="text-xs font-black text-center leading-tight">{g.name}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
