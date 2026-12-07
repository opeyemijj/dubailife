"use client";

// Which phone and browser this is, and whether it's another app's built-in browser (TikTok, Instagram, Facebook…),
// where the game can't be installed, Google sign-in is refused and progress may not be kept. Used by the
// "Open in your browser" screen (pwa/InAppBrowserGate) and the install numbers in the back office (pwa/DeviceNote).

import { pendingInvite } from "@/lib/invites";

export type InApp = "tiktok" | "instagram" | "facebook" | "snapchat" | "messenger" | "linkedin" | "line" | "other";
export type Platform = "ios" | "android" | "desktop";
export type Browser = "safari" | "chrome" | "samsung" | "edge" | "firefox" | "inapp" | "other";

const ua = () => (typeof navigator === "undefined" ? "" : navigator.userAgent);

export function platform(): Platform {
  const u = ua();
  if (/iphone|ipad|ipod/i.test(u) || (typeof navigator !== "undefined" && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)) return "ios";
  if (/android/i.test(u)) return "android";
  return "desktop";
}

/** The app whose built-in browser this is, or null in a real browser. */
export function inAppBrowser(): InApp | null {
  const u = ua();
  if (/Instagram/i.test(u)) return "instagram";
  if (/musical_ly|BytedanceWebview|TikTok|trill_/i.test(u)) return "tiktok";
  if (/FBAN\/Messenger|MessengerForiOS|FB_IAB\/MESSENGER/i.test(u)) return "messenger";
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(u)) return "facebook";
  if (/Snapchat/i.test(u)) return "snapchat";
  if (/LinkedInApp/i.test(u)) return "linkedin";
  if (/\bLine\//.test(u)) return "line";
  // Any other Android app showing web pages itself (a "WebView").
  if (/android/i.test(u) && /; wv\)/.test(u)) return "other";
  return null;
}

export function browser(): Browser {
  if (inAppBrowser()) return "inapp";
  const u = ua();
  if (/SamsungBrowser/i.test(u)) return "samsung";
  if (/Edg(A|iOS)?\//.test(u)) return "edge";
  if (/Firefox|FxiOS/i.test(u)) return "firefox";
  if (/Chrome|CriOS|Chromium/i.test(u)) return "chrome";
  if (/Safari/i.test(u)) return "safari";
  return "other";
}

export const isStandalone = () =>
  typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);

/** This page's link, with the invite it came with (saved when it opened), so the friend still counts in the browser. */
export function linkToCarry(): string {
  const url = new URL(window.location.href);
  const keep = (param: string, key: string) => {
    if (url.searchParams.has(param)) return;
    try { const v = localStorage.getItem(key); if (v) url.searchParams.set(param, v); } catch { /* storage blocked */ }
  };
  keep("ref", "dl_ref");
  keep("via", "dl_via");
  keep("go", "dl_go");
  const inv = pendingInvite();
  if (inv && !url.searchParams.has("invite")) url.searchParams.set("invite", inv);
  return url.toString();
}

/** A link that opens this page in the phone's real browser: Chrome on Android; Safari on iPhone (iOS 17 and later). */
export function escapeLink(): string | null {
  const link = new URL(linkToCarry());
  const rest = `${link.host}${link.pathname}${link.search}`;
  const p = platform();
  if (p === "android") return `intent://${rest}#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(link.toString())};end`;
  if (p === "ios") return `x-safari-https://${rest}`;
  return null;
}

export const APP_NAMES: Record<InApp, string> = {
  tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", snapchat: "Snapchat", messenger: "Messenger", linkedin: "LinkedIn", line: "LINE", other: "this app",
};
