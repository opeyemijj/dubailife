"use client";

// Graphics quality: how hard the 3D scenes work this phone (and so its battery and how warm it gets).
//   High     – as it's always been: sharpest picture (up to 1.5× pixels on a computer, 1.35× on a phone), shadows on a
//              computer, smooth edges, 60 frames a second when you move.
//   Balanced – nearly the same look for about a third less work: 1.15× pixels, softer shadows, no edge smoothing,
//              fewer frames while you're just looking.
//   Saver    – battery first: 0.75× pixels, no shadows, matte surfaces, two lamps, no sparkles (three/LiteScene),
//              30 frames a second when you move, 8 when you look, fewer people around, a still map and fewer
//              online checks.
// Everyone starts on Balanced (Medium) until they pick a level (asked while signing up or after logging in on a
// device: GraphicsChoice; any time in Settings or the top menu).
// Auto is one of the choices: it starts from how strong the phone is
// (lib/device deviceScore) and the battery (when the browser says: low and not charging → Saver), and steps down by
// itself when a scene can't keep up (AdaptiveFrames watches the frame rate). A step down is remembered for 7 days.
// Every scene reads it through canvasQuality() (lib/device) and AdaptiveFrames.

import { useSyncExternalStore } from "react";

export type Tier = "high" | "balanced" | "saver";
export type QualitySetting = "auto" | Tier;
const ORDER: Tier[] = ["saver", "balanced", "high"];

const KEY = "dl_graphics", LEARNED = "dl_graphics_auto", OLD_ECO = "dl_eco_battery_saver_v1", EVENT = "dl:graphics";
const LEARN_DAYS = 7;

export interface TierSpec {
  /** Most pixels per CSS pixel. */
  maxDpr: number; shadows: boolean; shadowMap: number; antialias: boolean;
  /** Frames a second while you're touching, and the most when you're just looking. */
  activeFps: number; idleFps: number;
  /** Share of optional extras (crowds, props far away) a scene may draw. */
  detail: number;
}
export const TIERS: Record<Tier, TierSpec> = {
  high: { maxDpr: 1.5, shadows: true, shadowMap: 1024, antialias: true, activeFps: 60, idleFps: 30, detail: 1 },
  balanced: { maxDpr: 1.15, shadows: true, shadowMap: 512, antialias: false, activeFps: 60, idleFps: 24, detail: 0.7 },
  saver: { maxDpr: 0.75, shadows: false, shadowMap: 512, antialias: false, activeFps: 30, idleFps: 8, detail: 0.5 },
};

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* blocked */ } };

export function qualitySetting(): QualitySetting {
  if (typeof window === "undefined") return "balanced";
  const v = read(KEY);
  if (v === "auto" || v === "high" || v === "balanced" || v === "saver") return v;
  // The old Eco Mode switch stays Low; not picked yet: Medium.
  return read(OLD_ECO) === "1" ? "saver" : "balanced";
}

let batteryLow = false;
let batteryWired = false;
function wireBattery() {
  if (batteryWired || typeof navigator === "undefined") return;
  batteryWired = true;
  const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (e: string, f: () => void) => void }> };
  void nav.getBattery?.().then((b) => {
    const check = () => { const low = !b.charging && b.level <= 0.2; if (low !== batteryLow) { batteryLow = low; changed(); } };
    check();
    b.addEventListener("levelchange", check); b.addEventListener("chargingchange", check);
  }).catch(() => { /* not offered */ });
}

/** What Auto starts from on this device. */
export function deviceTier(score: number): Tier {
  return score >= 13 ? "high" : score >= 9 ? "balanced" : "saver";
}
/** A step down Auto learned (a scene that couldn't keep up), while it lasts. */
function learned(): Tier | null {
  const v = read(LEARNED);
  if (!v) return null;
  const [tier, at] = v.split("@");
  if (!ORDER.includes(tier as Tier) || Date.now() - Number(at) > LEARN_DAYS * 86400000) { write(LEARNED, null); return null; }
  return tier as Tier;
}

let device: Tier | null = null;
/** The tier in use now. */
export function currentTier(): Tier {
  if (typeof window === "undefined") return "balanced";
  const s = qualitySetting();
  if (s !== "auto") return s;
  wireBattery();
  if (device === null) {
    // lib/device tells it how strong this device is (setDeviceInfo) the first time a scene asks.
    const d = (window as unknown as { __dlDevice?: { score: number } }).__dlDevice;
    device = deviceTier(d?.score ?? 10);
  }
  let t = device;
  const l = learned();
  if (l && ORDER.indexOf(l) < ORDER.indexOf(t)) t = l;
  if (batteryLow) t = "saver";
  return t;
}
/** Has the player picked a level (or the old Eco Mode)? If not, they're asked once (GraphicsChoice). */
export function hasChosenQuality(): boolean {
  const v = read(KEY);
  return !!v || read(OLD_ECO) === "1";
}

/** Tells Auto how strong this device is (lib/device, once). */
export function setDeviceInfo(score: number) {
  (window as unknown as { __dlDevice?: { score: number } }).__dlDevice = { score };
  device = null;
}

const listeners = new Set<() => void>();
function changed() { listeners.forEach((l) => l()); if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT)); }

export function setQualitySetting(s: QualitySetting) {
  write(KEY, s);
  write(OLD_ECO, null);
  if (s === "auto") write(LEARNED, null);
  changed();
}

/**
 * Auto only: a scene couldn't keep up at this tier, so step down one (remembered for 7 days). Returns the new tier,
 * or null if it can't go lower or the player chose a tier themselves.
 */
export function stepDown(): Tier | null {
  if (qualitySetting() !== "auto") return null;
  const now = currentTier(), i = ORDER.indexOf(now);
  if (i <= 0) return null;
  const next = ORDER[i - 1];
  write(LEARNED, `${next}@${Date.now()}`);
  changed();
  return next;
}

/** The tier in use, kept current (Settings, a step down, the battery). */
export function useTier(): Tier {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, currentTier, () => "balanced" as Tier);
}
export function useQualitySetting(): QualitySetting {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, qualitySetting, () => "balanced" as QualitySetting);
}
export const GRAPHICS_EVENT = EVENT;
