// City Night (src/data/life/city-night.json): every night at 21:00 Dubai time, one venue (by weekday) where
// everyone's invited. Upcoming from announceMinutes before, live for `minutes`.

import CFG from "@/data/life/city-night.json";

const H = 3_600_000, M = 60_000, GST = 4 * H;

export interface CityNight { place: string; venue: string; name: string; theme: string; icon: string; startsAt: number; endsAt: number; live: boolean; href: string }

/** Tonight's (or the one on now, after midnight it's still last night's until it ends). Null outside the window. */
export function cityNight(now: number): CityNight | null {
  const local = now + GST;
  const dayStart = Math.floor(local / (24 * H)) * 24 * H - GST; // Dubai midnight, as a UTC instant
  for (const start of [dayStart + CFG.hour * H, dayStart - 24 * H + CFG.hour * H]) {
    const end = start + CFG.minutes * M;
    if (now >= start - CFG.announceMinutes * M && now < end) {
      const dow = new Date(start + GST).getUTCDay();
      const n = CFG.nights[dow];
      return { ...n, startsAt: start, endsAt: end, live: now >= start, href: `/place/${n.place}/${n.venue}` };
    }
  }
  return null;
}

/** "in 25 min" / "in 2h 10m". */
export function startsIn(n: CityNight, now: number): string {
  const m = Math.max(1, Math.ceil((n.startsAt - now) / M));
  return m < 60 ? `in ${m} min` : `in ${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;
}

/** The next City Night that hasn't ended: tonight's (or the one on now), else tomorrow's. Always one, for listings. */
export function nextCityNight(now: number): CityNight {
  const local = now + GST;
  const dayStart = Math.floor(local / (24 * H)) * 24 * H - GST;
  for (const start of [dayStart - 24 * H + CFG.hour * H, dayStart + CFG.hour * H, dayStart + 24 * H + CFG.hour * H]) {
    const end = start + CFG.minutes * M;
    if (now < end) {
      const n = CFG.nights[new Date(start + GST).getUTCDay()];
      return { ...n, startsAt: start, endsAt: end, live: now >= start, href: `/place/${n.place}/${n.venue}` };
    }
  }
  throw new Error("unreachable");
}
