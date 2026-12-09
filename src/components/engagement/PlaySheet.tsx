"use client";

// Play: the game cards on the Play tab (/play). Each card says what you do and what it pays, shows this week's quest for that game if there is one, and is
// tagged NEW until you've opened it on this device (a convenience only; nothing depends on it).

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { QUEST_INFO, loadWeeklyQuests, type WeeklyQuest } from "@/lib/gems";
import { openPhone } from "@/components/layout/PhoneOverlay";
import ENG from "@/data/engagement/engagement.json";
import { gameAudio } from "@/utils/gameAudio";

const OPEN = "dubai:open-play";
export const openPlay = () => window.dispatchEvent(new CustomEvent(OPEN));

export interface PlayGame { id: string; icon: string; name: string; hook: string; pays: string; href?: string; phone?: "games"; tone: string; quest?: string; when?: () => string | null }
const NY = ENG.newYear;
// What a card says it pays, from the games' own config (so it can't go stale when the economy changes).
const aed = (n: number) => `AED ${Math.round(n).toLocaleString("en-US")}`;
const LG = ENG.levelGames.games as Record<string, { reward: { base: number; perLevel: number }; starsX: number[] }>;
const perLevel = (id: string) => { const g = LG[id]; return `Up to ${aed((g.reward.base + g.reward.perLevel) * g.starsX[g.starsX.length - 1])} at level 1, more each level`; };
const BURJ_MAX = Math.max(...ENG.landmarks.stages.map((x) => x.gems));
export const PLAY_GAMES: PlayGame[] = [
  { id: "karak", icon: "☕", name: "Karak Rush", hook: "Run the café: brew karak, bake, serve customers before they storm off.", pays: "AED every shift", href: "/cafe?play=1", tone: "from-amber-500 to-orange-600", quest: "cafe" },
  { id: "kfc", icon: "🍗", name: "KFC Kitchen", hook: "Work the fryers at KFC on Sheikh Zayed Road: fry chicken, pack buckets, pour drinks, serve the queue before it walks out.", pays: perLevel("kfc"), href: "/kitchen/kfc", tone: "from-red-600 to-red-900" },
  { id: "mcd", icon: "🍔", name: "McDonald's Kitchen", hook: "Grill the patties, build the burgers, fry, pour and serve at McDonald's. Burn it and you pay.", pays: perLevel("mcd"), href: "/kitchen/mcd", tone: "from-red-600 to-yellow-500" },
  { id: "jam", icon: "🚗", name: "Traffic Jam", hook: "Tap the cars out of Dubai's jammed junctions. Crash and you pay the repairs. Hundreds of levels.", pays: perLevel("jam"), href: "/jam", tone: "from-sky-500 to-blue-700" },
  { id: "match", icon: "💎", name: "Gold Souk Match", hook: "Swipe gold, pearls and gems into lines of three. Rockets, bombs and hundreds of levels.", pays: perLevel("match"), href: "/match", tone: "from-fuchsia-600 to-amber-600" },
  { id: "dice", icon: "🎲", name: "Dubai Dice Board", hook: "Roll round the city, dodge the Salik tolls and speed cameras, and build its landmarks. Then on to the next city.", pays: `AED for every build · ${aed(ENG.diceBoard.boardAed)}+ a city`, href: "/dice", tone: "from-cyan-500 to-sky-700" },
  { id: "dune", icon: "🏜️", name: "Dune Bash", hook: "Race a buggy over the desert dunes to camp. Grab the gold, watch your fuel, don't land on your roof.", pays: perLevel("dune"), href: "/dune", tone: "from-orange-500 to-rose-700" },
  { id: "burj", icon: "🏗️", name: "Build the Burj", hook: "Swing floors in with the crane and stack the tallest tower in the city.", pays: `Up to ${aed(BURJ_MAX)} a stage`, href: "/landmarks", tone: "from-sky-500 to-indigo-600", quest: "burj" },
  { id: "souk", icon: "🕌", name: "The Souk", hook: "Walk the market, haggle with the merchants, buy from players' stalls, find hidden lamps.", pays: "Bargains + AED lamps", href: "/souk", tone: "from-yellow-500 to-amber-700", quest: "souk" },
  { id: "sky", icon: "🎆", name: NY.name, hook: "Tap the fireworks over the skyline and fill the city's Sky Meter together.", pays: `Up to ${aed(NY.maxAedPerShow)} a show`, href: "/newyear", tone: "from-violet-600 to-pink-600",
    when: () => { const now = Date.now(); return now < Date.parse(NY.opens) ? `Opens ${new Date(NY.opens).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · practise now` : now < Date.parse(NY.closes) ? "Live now" : null; } },
  { id: "arcade", icon: "🎮", name: "Arcade", hook: "Quick games on your phone: racing, puzzles and more.", pays: "AED + skills", phone: "games", tone: "from-emerald-500 to-teal-700", quest: "games" },
];
const LIVE_GAMES = PLAY_GAMES.filter((g) => !g.when || g.when() !== null);

// ---------------------------------------------------------------- which games you've opened (this device)
const KEY = "dl-play-seen";
const listeners = new Set<() => void>();
let cache: string | null = null;
const readSeen = () => { if (cache === null) { try { cache = localStorage.getItem(KEY) ?? ""; } catch { cache = ""; } } return cache; };
export const markPlaySeen = (id: string) => markSeen(id);
/** The games you've opened (this device), for NEW tags elsewhere (the More menu). */
export function usePlaySeen(): Set<string> {
  const seen = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, readSeen, () => "*");
  return new Set(seen === "*" ? PLAY_GAMES.map((g) => g.id) : seen.split(","));
}
function markSeen(id: string) {
  const s = new Set(readSeen().split(",").filter(Boolean)); s.add(id); cache = [...s].join(",");
  try { localStorage.setItem(KEY, cache); } catch { /* storage blocked */ }
  listeners.forEach((l) => l());
}
/** How many games you haven't opened yet: the badge on the 🎮 button. */
export function useUnplayed(): number {
  const seen = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, readSeen, () => "*");
  if (seen === "*") return 0;
  const s = new Set(seen.split(","));
  return LIVE_GAMES.filter((g) => g.id !== "arcade" && !s.has(g.id)).length;
}

/** "Open Play" from anywhere (What's new, old links): the Play tab. */
export function PlaySheetHost() {
  const router = useRouter();
  useEffect(() => { const f = () => router.push("/play"); window.addEventListener(OPEN, f); return () => window.removeEventListener(OPEN, f); }, [router]);
  return null;
}

/** The game cards at the top of the Play tab: what you do, what it pays, NEW until opened, this week's quest. */
export function PlayCards() {
  const router = useRouter();
  const seen = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, readSeen, () => "");
  const [quests, setQuests] = useState<WeeklyQuest[] | null>(null);
  useEffect(() => { void loadWeeklyQuests().then((q) => setQuests(q?.quests ?? [])); }, []);
  const go = (g: PlayGame) => {
    gameAudio.playConfirmSound(); markSeen(g.id);
    if (g.phone) openPhone(g.phone); else if (g.href) router.push(g.href);
  };
  const seenSet = new Set(seen.split(","));
  // The food jobs lead (a shift is a day's work); the other games are one tap away (the retention review, 2026-12-08).
  const [all, setAll] = useState(false);
  const games = LIVE_GAMES.filter((g) => g.id !== "arcade");
  return (
    <div className="space-y-3">
      {(all ? games : games.slice(0, 3)).map((g) => {
        const q = g.quest ? quests?.find((x) => x.id === g.quest && !x.claimed) : undefined, info = q ? QUEST_INFO[q.id] : null, when = g.when?.();
        return (
          <button key={g.id} onClick={() => go(g)} className={`relative w-full text-left rounded-3xl bg-gradient-to-br ${g.tone} p-4 shadow-lg active:scale-[0.98] transition-transform`}>
            {!seenSet.has(g.id) && <span className="absolute right-3 top-3 rounded-full bg-white text-rose-600 text-[10px] font-black px-2 py-0.5">NEW</span>}
            <div className="flex items-start gap-3">
              <span className="text-4xl leading-none">{g.icon}</span>
              <div className="flex-1 min-w-0 pr-8">
                <p className="font-black text-lg leading-tight">{g.name}</p>
                <p className="text-xs text-white/85 mt-0.5">{g.hook}</p>
                <p className="text-[11px] font-black mt-1.5 text-white/95">💰 {g.pays}{when ? ` · ${when}` : ""}</p>
                {q && info && <p className="mt-2 inline-block rounded-full bg-black/30 px-2.5 py-1 text-[11px] font-black">📋 This week: {info.label} · {q.count}/{q.target}{q.done ? " ✓ collect in Quests" : ""}</p>}
              </div>
            </div>
          </button>
        );
      })}
      {!all && games.length > 3 && <button onClick={() => setAll(true)} className="w-full h-12 rounded-2xl bg-white/10 font-black text-sm">🎮 More games ({games.length - 3})</button>}
    </div>
  );
}
