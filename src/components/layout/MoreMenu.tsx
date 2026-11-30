"use client";

// Me: your own things (profile, wallet, store, goals, to do, skills, album, invites, what's new, help), from the
// registry's "me" features (src/lib/features.ts). Your photo at the top of the map and Home opens it, and so does the
// floating button on pages without the bottom bar. A tap anywhere outside closes it.

import { useEffect, useState } from "react";
import { useRouter, usePathname } from "next/navigation";
import Link from "next/link";
import { SITE } from "@/lib/site";
import { UserRound, X } from "lucide-react";
import { featuresIn, type Feature } from "@/lib/features";
import { goFeature } from "@/lib/featureGo";
import { presetFor, rosterThumb } from "@/components/avatar/roster";
import { useCitizen } from "@/lib/citizenStore";
import { toTryCount, useDiscover } from "@/lib/discover";
import { usePhoneButtonsShown } from "@/lib/phoneButtons";
import { useScreenBusy } from "@/lib/popups";
import { gameAudio } from "@/utils/gameAudio";
import { ModalPortal } from "@/components/ui/modal-portal";
import { useCurrentCity } from "@/lib/city/presence";

/** Opens the Me menu (with the bottom bar's places too, where there's no bar). */
export const openMore = (nav = false) => window.dispatchEvent(new CustomEvent("dubai:open-more", { detail: { nav } }));

/** The count shown on the Me buttons: things still to try (To do). */
export function useMoreBadge(): number {
  useDiscover();
  // Things to try in the city you're in (lib/guide/cityGuide).
  const city = useCurrentCity().city;
  return toTryCount(city);
}

/** The Me menu: mounted once, near the root. Your photo at the top of the map and Home opens it; so does the
 *  floating button on pages without the bottom bar, where it also has the bar's places (Home, Map, Play, Gram). */
export function MoreSheet() {
  const { citizen } = useCitizen();
  const router = useRouter();
  const [open, setOpen] = useState<{ nav: boolean } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const count = useMoreBadge();
  useScreenBusy(!!open);
  useEffect(() => {
    const show = (e: Event) => { setNote(null); setOpen({ nav: !!(e as CustomEvent<{ nav?: boolean } | undefined>).detail?.nav }); };
    window.addEventListener("dubai:open-more", show);
    return () => window.removeEventListener("dubai:open-more", show);
  }, []);
  if (!open || !citizen?.id) return null;
  const go = (f: Feature) => {
    gameAudio.playClickSound();
    if (f.go !== "invite:") setOpen(null);
    void goFeature(f.go, router.push, citizen.username).then((r) => { if (r === "copied") setNote("Invite link copied. Send it to your friends!"); });
  };
  const avatarSrc = rosterThumb(presetFor(citizen.look ?? { gender: "woman" }));
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[175] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Me">
        {/* A tap anywhere outside the menu closes it. */}
        <div className="absolute inset-0 bg-slate-950/30" onClick={() => setOpen(null)} aria-hidden />
        <div className="relative w-full sm:max-w-sm bg-white rounded-t-[28px] sm:rounded-[28px] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-12px_40px_rgba(15,23,42,0.3)] animate-[sheetUp_0.2s_ease-out]">
          <div className="flex items-center gap-3 px-1 pb-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={avatarSrc} alt="" className="w-11 h-11 rounded-full bg-slate-100 object-cover object-top" />
            <div className="flex-1 min-w-0"><p className="text-lg font-black text-slate-900 leading-tight truncate">{citizen.name || "Me"}</p><p className="text-xs font-bold text-slate-500">@{citizen.username}</p></div>
            <button onClick={() => setOpen(null)} aria-label="Close" className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500"><X className="w-4 h-4" /></button>
          </div>
          {open.nav && (
            <div className="grid grid-cols-4 gap-1.5 mb-2 pb-2 border-b border-slate-100">
              {featuresIn("nav").map((f) => (
                <button key={f.id} onClick={() => go(f)} className="flex flex-col items-center gap-1 rounded-2xl py-2 bg-slate-50 active:scale-95 transition-transform">
                  <span className="text-xl leading-none">{f.icon}</span><span className="text-[11px] font-black text-slate-800">{f.name}</span>
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-4 gap-1.5">
            {featuresIn("me").map((f) => (
              <button key={f.id} onClick={() => go(f)} className="relative flex flex-col items-center gap-1.5 rounded-2xl p-2 hover:bg-slate-50 active:scale-95 transition-transform">
                <span className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center text-2xl">{f.icon}</span>
                <span className="text-[11px] font-black text-slate-800 leading-tight text-center">{f.name}</span>
                {f.id === "todo" && count > 0 ? <span className="absolute top-1 right-2 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center">{count > 99 ? "99+" : count}</span> : null}
              </button>
            ))}
          </div>
          {note && <p className="px-1 pt-2 text-xs font-bold text-violet-700">{note}</p>}
          {/* About and the socials. */}
          <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs font-bold text-slate-500">
            <Link href="/about" onClick={() => setOpen(null)} className="hover:text-slate-800">About</Link>
            {SITE.socials.map((n) => <a key={n.label} href={n.href} target="_blank" rel="noopener noreferrer" className="hover:text-slate-800">{n.label}</a>)}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/** On pages without the bottom bar (venues, places, journeys): under the floating phone button. Opens Me, with the
 *  bar's places (Home, Map, Play, Gram) at the top. */
export function MoreFab() {
  const { citizen } = useCitizen();
  const others = usePhoneButtonsShown();
  const pathname = usePathname() ?? "";
  const count = useMoreBadge();
  if (!citizen?.id || others > 0 || pathname.startsWith("/admin")) return null;
  return (
    <button
      onClick={() => { gameAudio.playClickSound(); openMore(true); }}
      aria-label={count ? `Me and menu, ${count} to try` : "Me and menu"}
      title="Me"
      className="dl-hide-clean fixed right-3 top-[calc(50%+2rem)] z-30 w-12 h-12 rounded-full bg-slate-950/90 text-white shadow-xl border border-white/15 flex items-center justify-center active:scale-90 transition-transform"
    >
      <UserRound className="w-5 h-5" />
      {count > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center ring-2 ring-white">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </button>
  );
}
