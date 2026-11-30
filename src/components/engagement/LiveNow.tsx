"use client";

// A slim "on now" pill under the top bar while a live event (not yet collected) or a flash boost is running (F-8, M-11).

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCitizen } from "@/lib/citizenStore";
import { loadWhatsOn, type WhatsOn } from "@/lib/playloops";
import ENG from "@/data/engagement/engagement.json";

export function LiveNowHost() {
  const { citizen } = useCitizen();
  const path = usePathname();
  const [on, setOn] = useState<WhatsOn | null>(null);
  useEffect(() => {
    if (!citizen?.id) return;
    let live = true;
    const check = () => void loadWhatsOn().then((r) => { if (live) setOn(r.data); });
    const first = setTimeout(check, 5000);
    const every = setInterval(check, 5 * 60_000);
    return () => { live = false; clearTimeout(first); clearInterval(every); };
  }, [citizen?.id]);
  const ev = on?.live.find((e) => !e.claimed);
  const boost = on?.boosts[0];
  if (!ev && !boost) return null;
  const ny = ev?.id === ENG.newYear.liveEvent;
  if (path?.startsWith("/events") || path?.startsWith("/newyear") || (boost && !ev && path?.startsWith("/cafe"))) return null;
  return (
    <Link href={ev ? (ny ? "/newyear" : "/events") : "/cafe"}
      className="fixed left-1/2 -translate-x-1/2 top-[calc(max(0.6rem,env(safe-area-inset-top))+3.4rem)] z-[49] rounded-full bg-gradient-to-r from-rose-500 to-amber-500 text-white text-xs font-black px-4 py-1.5 shadow-lg animate-pulse whitespace-nowrap">
      {ev ? `${ev.fx} Live now: ${ev.name}. Tap to be there` : `⚡ ${boost!.label} for a few minutes!`}
    </Link>
  );
}
