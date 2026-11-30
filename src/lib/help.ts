// "What do I do now?": the help topics (src/data/guide/help.json) with the game's real numbers filled in, and the
// ways to open them: openHelp (now, from a ❓ button or search), queueHelp (when something happens: shown as soon as
// the screen is clear, src/components/guide/HelpSheet.tsx), and searchHelp (the phone's search).

import HELP from "@/data/guide/help.json";
import CARS from "@/data/cars/cars.json";
import SERVICES from "@/data/economy/city-services.json";

export interface HelpStep { text: string; cta?: string; go?: string }
export interface HelpTopic { id: string; icon: string; title: string; why: string; steps: HelpStep[]; keywords: string[] }

const VALUES: Record<string, string> = {
  custodyHours: String(CARS.driving.custodyHours),
  bail: CARS.fakeLicence.bail.toLocaleString("en"),
  impoundDays: String(CARS.driving.impoundDays),
  releaseFee: CARS.driving.releaseFee.toLocaleString("en"),
  accidentFine: CARS.driving.accidentFine.toLocaleString("en"),
  revokeAfterAccidents: String(CARS.driving.revokeAfterAccidents),
  speedingFine: CARS.driving.speedingFine.toLocaleString("en"),
  radarOver: String(CARS.driving.radarOver),
  speedLimit: String(CARS.driving.speedLimit),
  hearingHours: String(SERVICES.police.hearingHours),
  reviewHours: String(SERVICES.police.accidentReviewHours),
  officerBounty: SERVICES.police.officerBounty.toLocaleString("en-US"),
  finePercent: String(SERVICES.police.finePercent),
};
const fill = (t: string) => t.replace(/\{(\w+)\}/g, (m, k: string) => VALUES[k] ?? m);

export const HELP_TOPICS: HelpTopic[] = (HELP.topics as HelpTopic[]).map((t) => ({
  ...t, why: fill(t.why), steps: t.steps.map((s) => ({ ...s, text: fill(s.text) })),
}));
export const helpTopic = (id: string) => HELP_TOPICS.find((t) => t.id === id) ?? null;

const OPEN = "dubai:open-help", QUEUE = "dubai:queue-help";
/** Opens a help topic now (or the list of them, with no id). */
export const openHelp = (id?: string) => window.dispatchEvent(new CustomEvent(OPEN, { detail: id ?? null }));
/** Shows a help topic as soon as the screen is clear (after an arrest scene, the cell, a sheet…). */
export function queueHelp(id: string) {
  try { const q = JSON.parse(sessionStorage.getItem(QUEUE) ?? "[]") as string[]; if (!q.includes(id)) sessionStorage.setItem(QUEUE, JSON.stringify([...q, id])); } catch { /* storage blocked */ }
  window.dispatchEvent(new CustomEvent(QUEUE));
}
export const HELP_EVENTS = { OPEN, QUEUE };
export function takeQueued(): string | null {
  try {
    const q = JSON.parse(sessionStorage.getItem(QUEUE) ?? "[]") as string[];
    if (!q.length) return null;
    sessionStorage.setItem(QUEUE, JSON.stringify(q.slice(1)));
    return q[0];
  } catch { return null; }
}
export function hasQueued(): boolean {
  try { return (JSON.parse(sessionStorage.getItem(QUEUE) ?? "[]") as string[]).length > 0; } catch { return false; }
}

/** Help topics matching what someone typed (title first, then the words they'd use). */
export function searchHelp(q: string): HelpTopic[] {
  const t = q.trim().toLowerCase();
  if (t.length < 3) return [];
  const words = t.split(/\s+/);
  const byTitle = HELP_TOPICS.filter((h) => h.title.toLowerCase().includes(t));
  const byWord = HELP_TOPICS.filter((h) => !byTitle.includes(h) && h.keywords.some((k) => k.includes(t) || words.includes(k)));
  return [...byTitle, ...byWord].slice(0, 4);
}
