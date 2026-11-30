"use client";

// Play: every game in one place, from the 🎮 button on the map and Home's right-hand rail (and the More menu's Games
// group). Each card says what you do and what it pays, shows this week's quest for that game if there is one, and is
// tagged NEW until you've opened it on this device (a convenience only; nothing depends on it).

import { useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";
import { ModalPortal } from "@/components/ui/modal-portal";
import { useCitizen } from "@/lib/citizenStore";
import { QUEST_INFO, loadWeeklyQuests, type WeeklyQuest } from "@/lib/gems";
import { openPhone } from "@/components/layout/PhoneOverlay";
import ENG from "@/data/engagement/engagement.json";
import { gameAudio } from "@/utils/gameAudio";

const OPEN = "dubai:open-play";
export const openPlay = () => window.dispatchEvent(new CustomEvent(OPEN));

export interface PlayGame { id: string; icon: string; name: string; hook: string; pays: string; href?: string; phone?: "games"; tone: string; quest?: string; when?: () => string | null }
const NY = ENG.newYear;
export const PLAY_GAMES: PlayGame[] = [
  { id: "karak", icon: "☕", name: "Karak Rush", hook: "Run the café: brew karak, bake, serve customers before they storm off.", pays: "AED every shift", href: "/cafe?play=1", tone: "from-amber-500 to-orange-600", quest: "cafe" },
  { id: "burj", icon: "🏗️", name: "Build the Burj", hook: "Swing floors in with the crane and stack the tallest tower in the city.", pays: "Up to AED 500k a stage", href: "/landmarks", tone: "from-sky-500 to-indigo-600", quest: "burj" },
  { id: "souk", icon: "🕌", name: "The Souk", hook: "Walk the market, haggle with the merchants, buy from players' stalls, find hidden lamps.", pays: "Bargains + AED lamps", href: "/souk", tone: "from-yellow-500 to-amber-700", quest: "souk" },
  { id: "sky", icon: "🎆", name: NY.name, hook: "Tap the fireworks over the skyline and fill the city's Sky Meter together.", pays: "Up to AED 150k a show", href: "/newyear", tone: "from-violet-600 to-pink-600",
    when: () => { const now = Date.now(); return now < Date.parse(NY.opens) ? `Opens ${new Date(NY.opens).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · practise now` : now < Date.parse(NY.closes) ? "Live now" : null; } },
  { id: "sneak", icon: "🥷", name: "Sneak In", hook: "Crash a friend's party: get past their guards' flashlights without being spotted.", pays: "2% of their cash", href: "/profile", tone: "from-slate-700 to-rose-700", quest: "sneak" },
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

export function PlaySheetHost() {
  const { citizen } = useCitizen();
  const [open, setOpen] = useState(false);
  useEffect(() => { const f = () => setOpen(true); window.addEventListener(OPEN, f); return () => window.removeEventListener(OPEN, f); }, []);
  if (!open || !citizen) return null;
  return <PlaySheet onClose={() => setOpen(false)} />;
}

export function PlaySheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const seen = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, readSeen, () => "");
  const [quests, setQuests] = useState<WeeklyQuest[] | null>(null);
  useEffect(() => { void loadWeeklyQuests().then((q) => setQuests(q?.quests ?? [])); }, []);
  const go = (g: PlayGame) => {
    gameAudio.playConfirmSound(); markSeen(g.id); onClose();
    if (g.phone) openPhone(g.phone); else if (g.href) router.push(g.href);
  };
  const seenSet = new Set(seen.split(","));
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] bg-black/70 flex items-end sm:items-center justify-center" onClick={onClose}>
        <div onClick={(e) => e.stopPropagation()} className="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-[2rem] sm:rounded-[2rem] bg-slate-950 text-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
          <div className="flex items-center justify-between">
            <div><h2 className="text-2xl font-black">🎮 Play</h2><p className="text-xs text-white/60">3D games that pay game AED. Pick one!</p></div>
            <button onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center"><X className="w-4 h-4" /></button>
          </div>
          {LIVE_GAMES.map((g) => {
            const q = g.quest ? quests?.find((x) => x.id === g.quest && !x.claimed) : undefined, info = q ? QUEST_INFO[q.id] : null, when = g.when?.();
            return (
              <button key={g.id} onClick={() => go(g)} className={`relative w-full text-left rounded-3xl bg-gradient-to-br ${g.tone} p-4 shadow-lg active:scale-[0.98] transition-transform`}>
                {!seenSet.has(g.id) && g.id !== "arcade" && <span className="absolute right-3 top-3 rounded-full bg-white text-rose-600 text-[10px] font-black px-2 py-0.5">NEW</span>}
                <div className="flex items-start gap-3">
                  <span className="text-4xl leading-none">{g.icon}</span>
                  <div className="flex-1 min-w-0 pr-8">
                    <p className="font-black text-lg leading-tight">{g.name}</p>
                    <p className="text-xs text-white/85 mt-0.5">{g.hook}</p>
                    <p className="text-[11px] font-black mt-1.5 text-white/95">💰 {g.pays}{when ? ` · ${when}` : ""}</p>
                    {g.id === "sneak" && <p className="text-[11px] text-white/75 mt-0.5">Open a friend&apos;s profile and tap “Crash their party”.</p>}
                    {q && info && <p className="mt-2 inline-block rounded-full bg-black/30 px-2.5 py-1 text-[11px] font-black">📋 This week: {info.label} · {q.count}/{q.target}{q.done ? " ✓ collect in Quests" : ""}</p>}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </ModalPortal>
  );
}
