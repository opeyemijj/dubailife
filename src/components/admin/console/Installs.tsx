"use client";

// App installs in the back office (/admin/installs; public.admin_install_report): how many players installed the app,
// by phone and browser, how many have notifications on, and visitors who opened the game inside TikTok, Instagram…
// (where it can't be installed) and whether they moved to a real browser. Device numbers start from when tracking
// began (*_install_tracking.sql): players are counted as they next open the game.

import { useEffect, useState } from "react";
import { Page, Card, Stat, Table, db } from "./ui";
import { APP_NAMES, type InApp } from "@/lib/browserKind";

interface Report {
  players: number; installed: number; tracked: number; pushOn: number;
  byPlatform: Array<{ platform: string; players: number; installed: number; inApp: number }>;
  byBrowser: Array<{ browser: string; players: number; installed: number }>;
  inApp: Array<{ app: string; platform: string; shown: number; escaped: number; stayed: number }>;
  daily: Array<{ day: string; players: number; installed: number }>;
}
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");
const PLATFORM: Record<string, string> = { ios: "iPhone / iPad", android: "Android", desktop: "Computer", other: "Other" };
const BROWSER: Record<string, string> = { safari: "Safari", chrome: "Chrome", samsung: "Samsung Internet", edge: "Edge", firefox: "Firefox", other: "Other", inapp: "In another app" };

export function Installs() {
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void db().rpc("admin_install_report").then(({ data, error }) => { setR(data as Report); setErr(error?.message ?? null); }); }, []);
  if (err) return <Page title="App installs"><p className="text-sm text-rose-600">{err}</p></Page>;
  if (!r) return <Page title="App installs"><p className="text-sm text-slate-500">Loading…</p></Page>;
  return (
    <Page title="App installs" subtitle="Players are counted by device as they next open the game, so the breakdowns fill up over the coming days.">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Players" value={r.players} />
        <Stat label="Installed the app" value={r.installed} hint={pct(r.installed, r.players)} tone="emerald" />
        <Stat label="Notifications on" value={r.pushOn} hint={pct(r.pushOn, r.players)} tone="sky" />
        <Stat label="Device known" value={r.tracked} hint="players seen since tracking began" />
      </div>

      <Card title="By phone">
        <Table head={["Device", "Players", "Installed", "Install rate", "Playing inside another app"]} empty={r.byPlatform.length === 0}>
          {r.byPlatform.map((p) => (
            <tr key={p.platform}><td className="px-3 py-2 font-bold">{PLATFORM[p.platform] ?? p.platform}</td><td className="px-3 py-2">{p.players}</td><td className="px-3 py-2">{p.installed}</td><td className="px-3 py-2">{pct(p.installed, p.players)}</td><td className="px-3 py-2">{p.inApp}</td></tr>
          ))}
        </Table>
      </Card>

      <Card title="By browser (last used)">
        <Table head={["Browser", "Players", "Installed"]} empty={r.byBrowser.length === 0}>
          {r.byBrowser.map((b) => (
            <tr key={b.browser}><td className="px-3 py-2 font-bold">{BROWSER[b.browser] ?? APP_NAMES[b.browser as InApp] ?? b.browser}</td><td className="px-3 py-2">{b.players}</td><td className="px-3 py-2">{b.installed}</td></tr>
          ))}
        </Table>
      </Card>

      <Card title="Opened inside another app (last 30 days)">
        <p className="text-xs text-slate-500 mb-3">Visitors who opened the game in TikTok, Instagram, Facebook… saw “Open in your browser”. Moved: tapped the button. Stayed: chose to carry on there.</p>
        <Table head={["App", "Phone", "Shown", "Moved to browser", "Stayed"]} empty={r.inApp.length === 0}>
          {r.inApp.map((v) => (
            <tr key={v.app + v.platform}><td className="px-3 py-2 font-bold">{APP_NAMES[v.app as InApp] ?? v.app}</td><td className="px-3 py-2">{PLATFORM[v.platform] ?? v.platform}</td><td className="px-3 py-2">{v.shown}</td><td className="px-3 py-2">{v.escaped} ({pct(v.escaped, v.shown)})</td><td className="px-3 py-2">{v.stayed}</td></tr>
          ))}
        </Table>
      </Card>

      <Card title="New players by day (last 30 days)">
        <Table head={["Day", "New players seen", "Installed"]} empty={r.daily.length === 0}>
          {r.daily.map((d) => (
            <tr key={d.day}><td className="px-3 py-2">{d.day}</td><td className="px-3 py-2">{d.players}</td><td className="px-3 py-2">{d.installed} ({pct(d.installed, d.players)})</td></tr>
          ))}
        </Table>
      </Card>
    </Page>
  );
}
