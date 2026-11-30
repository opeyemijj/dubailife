"use client";

// A gift from a friend (F-10): the item is already theirs; this tells them who sent it, with the note, and offers to wear it.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useCitizen } from "@/lib/citizenStore";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { ModalPortal } from "@/components/ui/modal-portal";
import { itemById, loadNewGifts, openGifts, type NewGift } from "@/lib/gems";
import { gameAudio } from "@/utils/gameAudio";

export function GiftInboxHost() {
  const { citizen } = useCitizen();
  const [gifts, setGifts] = useState<NewGift[]>([]);
  useEffect(() => {
    if (!citizen?.id) return;
    let live = true;
    const check = () => void loadNewGifts().then((g) => { if (live) setGifts(g); });
    const first = setTimeout(check, 4000);
    const every = setInterval(check, 90_000);
    return () => { live = false; clearTimeout(first); clearInterval(every); };
  }, [citizen?.id]);
  const turn = usePopupTurn("gift-inbox", gifts.length > 0, POPUP.live);
  if (!turn) return null;
  const close = () => { void openGifts(); setGifts([]); };
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[232] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="You got a gift">
        <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={close} aria-hidden />
        <div className="relative w-full sm:max-w-md rounded-t-[2rem] sm:rounded-[2rem] bg-gradient-to-b from-fuchsia-50 to-white text-slate-900 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 shadow-2xl text-center">
          <p className="text-5xl">🎁</p>
          <h2 className="text-2xl font-black">{gifts.length === 1 ? `@${gifts[0].from} sent you a gift!` : `You got ${gifts.length} gifts!`}</h2>
          <ul className="space-y-2 text-left">
            {gifts.map((g) => (
              <li key={g.id} className="rounded-2xl bg-white border border-fuchsia-100 p-3">
                <p className="font-black">{itemById(g.item)?.name ?? g.item}</p>
                <p className="text-xs text-slate-500">From <Link href={`/u/${g.from}`} onClick={close} className="font-bold underline">@{g.from}</Link>{g.note ? `: “${g.note}”` : ""}</p>
              </li>
            ))}
          </ul>
          <Link href="/store" onClick={() => { gameAudio.playClickSound(); close(); }} className="block w-full h-12 leading-[3rem] rounded-2xl bg-fuchsia-600 text-white font-black">See it in the Store</Link>
          <button onClick={close} className="w-full text-sm font-bold text-slate-500">Close</button>
        </div>
      </div>
    </ModalPortal>
  );
}
