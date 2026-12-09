"use client";

// The free first shift, and who goes on to make an account (owner, 2026-12-09: "will people just play for free and
// leave?"). From admin_guest_funnel(): per Dubai day, guests who started and finished their shift (anonymous counts,
// once per device), and accounts that collected a guest shift (sign-up or log-in). Admins aren't counted.

import { useEffect, useState } from "react";
import { Card, Stat, Table, db } from "./ui";

interface Day { day: string; started: number; finished: number; claimed: number }

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

export function GuestFunnel() {
  const [days, setDays] = useState<Day[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void db().rpc("admin_guest_funnel", { p_days: 30 }).then(({ data, error: e }) => {
      if (e) setError(e.message.includes("admin_guest_funnel") ? "Run the guest funnel migration (20270309001000) to see this." : e.message);
      else setDays(data as Day[]);
    });
  }, []);
  const title = "🍵 Free first shift → account";
  if (error) return <Card title={title}><p className="text-sm text-slate-500">{error}</p></Card>;
  if (!days) return <Card title={title}><p className="text-sm text-slate-400">Loading…</p></Card>;

  const week = days.slice(0, 7);
  const sum = (k: "started" | "finished" | "claimed") => week.reduce((s, d) => s + d[k], 0);
  const started = sum("started"), finished = sum("finished"), claimed = sum("claimed");
  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Guests who started a shift (7 days)" value={started} hint="Picked a job and walked in, logged out" tone="slate" />
        <Stat label="Finished it" value={`${pct(finished, started)}%`} hint={`${finished} of ${started}`} tone="sky" />
        <Stat label="Then made an account" value={`${pct(claimed, finished)}%`} hint={`${claimed} collected their shift's pay (sign-up or log-in)`} tone={pct(claimed, finished) >= 40 ? "emerald" : "amber"} />
        <Stat label="Played and left" value={Math.max(0, finished - claimed)} hint="Finished the free shift, no account yet" tone="rose" />
      </div>
      <Table head={["Day", "Started", "Finished", "Made an account", "Of finished"]} empty={!days.length}>
        {days.slice(0, 14).map((d) => (
          <tr key={d.day}>
            <td className="px-3 py-2 whitespace-nowrap">{shortDay(d.day)}</td>
            <td className="px-3 py-2">{d.started}</td>
            <td className="px-3 py-2">{d.finished}</td>
            <td className="px-3 py-2">{d.claimed}</td>
            <td className="px-3 py-2">{d.finished ? `${pct(d.claimed, d.finished)}%` : "—"}</td>
          </tr>
        ))}
      </Table>
    </section>
  );
}
