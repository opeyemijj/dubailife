"use client";

// Emotes (F-6): a 💃 button in venues and parties opens your emotes: Wave and Clap for everyone, plus the ones from the
// Store and the season pass. Your avatar plays the move and its emoji floats over your head for everyone in the room.

import { useState } from "react";
import Link from "next/link";
import { FREE_EMOTES, itemById, useMyEmotes } from "@/lib/gems";
import { gameAudio } from "@/utils/gameAudio";

export interface Emote { id: string; name: string; look: { clip: "dance" | "clap" | "wave"; fx: string } }

/** The emoji to show for an emote someone else used (only known emotes: nothing a sender types). */
export function emoteFx(id: string): string | null {
  return FREE_EMOTES.find((e) => e.id === id)?.look.fx ?? itemById(id)?.look?.fx ?? null;
}

export function EmoteButton({ userId, onEmote, className = "" }: { userId: string | null | undefined; onEmote: (e: Emote) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const emotes = useMyEmotes(userId) as Emote[];
  return (
    <div className="relative">
      <button onClick={() => { gameAudio.playClickSound(); setOpen((o) => !o); }} aria-label="Emotes" aria-expanded={open}
        className={`w-14 h-14 rounded-[18px] shadow-xl bg-fuchsia-600 text-white flex flex-col items-center justify-center text-[10px] font-black ${className}`}>
        <span className="text-xl leading-none">💃</span>Emote
      </button>
      {open && (
        <div className="absolute left-16 top-0 z-50 w-56 rounded-3xl bg-slate-950/95 text-white p-2 shadow-2xl border border-white/10">
          <div className="grid grid-cols-3 gap-1.5">
            {emotes.map((e) => (
              <button key={e.id} onClick={() => { setOpen(false); gameAudio.playClickSound(); onEmote(e); }}
                className="rounded-2xl bg-white/10 hover:bg-white/20 py-2 flex flex-col items-center gap-0.5">
                <span className="text-2xl leading-none">{e.look.fx}</span>
                <span className="text-[10px] font-bold leading-tight text-center px-1">{e.name}</span>
              </button>
            ))}
          </div>
          <Link href="/store" className="mt-2 block text-center text-[11px] font-black text-fuchsia-300 underline">More emotes in the Store</Link>
        </div>
      )}
    </div>
  );
}
