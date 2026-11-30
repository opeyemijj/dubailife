"use client";

// Liking someone's home (R-13): once a week per home; the most-liked are the Homes of the week (Events).

import { useEffect, useState } from "react";
import { homeLikes, likeHome } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";

export function HomeLike({ id }: { id: string }) {
  const [h, setH] = useState<{ hasHome: boolean; week: number; total: number; liked: boolean } | null>(null);
  useEffect(() => { void homeLikes(id).then((r) => setH(r.data)); }, [id]);
  if (!h?.hasHome) return null;
  return (
    <button disabled={h.liked} onClick={async () => { const r = await likeHome(id); if (!r.error) { gameAudio.playClickSound(); setH({ ...h, liked: true, week: r.data ?? h.week + 1, total: h.total + 1 }); } }}
      className="w-full h-11 rounded-2xl bg-rose-500/20 text-rose-200 font-black text-sm disabled:opacity-70">
      {h.liked ? `❤️ You like their home · ${h.week} this week` : `🤍 Like their home · ${h.week} this week`}
    </button>
  );
}
