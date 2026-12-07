"use client";

// "Open Dubai Life in Safari/Chrome": opened inside TikTok, Instagram, Facebook… (lib/browserKind), the game can't be
// installed, Google sign-in is refused and progress may not be kept, so this covers the screen first, with a button
// that opens the same page (and the invite it came with) in the phone's browser, the steps for that app, and the
// link to copy. "Continue here anyway" lets them go on for this visit. Counted (anonymously) for the back office.

import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Copy, ExternalLink } from "lucide-react";
import TEXT from "@/data/guide/inapp.json";
import { APP_NAMES, escapeLink, inAppBrowser, linkToCarry, platform, type InApp } from "@/lib/browserKind";
import { supabase } from "@/lib/supabase/client";

const STAY = "dl_inapp_stay";
const noSubscribe = () => () => {};
const note = (app: InApp, action: "shown" | "escaped" | "stayed") => {
  const p = platform();
  void supabase().rpc("note_inapp", { p_app: app, p_platform: p === "desktop" ? "other" : p, p_action: action });
};

export function InAppBrowserGate() {
  const app = useSyncExternalStore(noSubscribe, inAppBrowser, () => null);
  const path = usePathname();
  const [stay, setStay] = useState(true);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!app) return;
    let s = false;
    try { s = sessionStorage.getItem(STAY) === "1"; } catch { /* storage blocked */ }
    const t = setTimeout(() => { setStay(s); if (!s) note(app, "shown"); }, 0);
    return () => clearTimeout(t);
  }, [app]);
  if (!app || stay || path?.startsWith("/admin")) return null;

  const ios = platform() === "ios";
  const fill = (s: string) => s.replace(/\{app\}/g, APP_NAMES[app]).replace(/\{browser\}/g, ios ? "Safari" : "Chrome");
  const open = () => {
    note(app, "escaped");
    const link = escapeLink();
    if (link) window.location.href = link;
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(linkToCarry()); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* not allowed */ }
  };
  const carryOn = () => {
    try { sessionStorage.setItem(STAY, "1"); } catch { /* storage blocked */ }
    note(app, "stayed");
    setStay(true);
  };
  const hasInvite = (() => { try { return !!(localStorage.getItem("dl_ref") || new URL(window.location.href).searchParams.get("ref")); } catch { return false; } })();

  return (
    <div className="fixed inset-0 z-[400] bg-gradient-to-b from-amber-50 to-white text-slate-900 overflow-y-auto" role="dialog" aria-modal="true" aria-label={fill(TEXT.title)}>
      <div className="max-w-sm mx-auto px-5 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5">
        <div className="text-center space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/icon-192.png" alt="" className="w-16 h-16 rounded-2xl mx-auto shadow-lg" />
          <h1 className="text-2xl font-black leading-tight">{fill(TEXT.title)}</h1>
          <p className="text-sm text-slate-600">{fill(TEXT.why)}</p>
        </div>
        <button onClick={open} className="w-full h-14 rounded-2xl bg-emerald-600 text-white text-lg font-black flex items-center justify-center gap-2 shadow-lg active:scale-[0.98]">
          <ExternalLink className="w-5 h-5" /> {fill(TEXT.button)}
        </button>
        <ol className="rounded-2xl bg-white border border-slate-200 p-4 space-y-2.5 shadow-sm">
          {TEXT.steps[app].map((st, i) => (
            <li key={i} className="flex gap-3 text-sm font-bold">
              <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-xs font-black flex items-center justify-center shrink-0">{i + 1}</span>
              <span>{fill(st)}</span>
            </li>
          ))}
        </ol>
        <div className="space-y-2">
          <p className="text-xs text-center text-slate-500">{fill(TEXT.orCopy)}</p>
          <button onClick={copy} className="w-full h-11 rounded-xl bg-slate-100 text-slate-800 text-sm font-black flex items-center justify-center gap-2">
            <Copy className="w-4 h-4" /> {copied ? "Copied ✓" : "Copy link"}
          </button>
        </div>
        {hasInvite && <p className="text-xs text-center font-bold text-emerald-700">🎟️ {TEXT.invite}</p>}
        <button onClick={carryOn} className="w-full text-xs font-bold text-slate-400 py-2">{TEXT.stay}</button>
      </div>
    </div>
  );
}
