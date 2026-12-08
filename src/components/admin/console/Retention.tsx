"use client";

// Retention (the retention review, 2026-12-08: "record these before you change anything, then compare 2 weeks
// after each change"). From admin_retention(): per signup day, how many moved in, worked a first shift, got a job
// and came back the next day (D1) and a week later (D7); and day by day, visits, sign-ups, active players and the
// most real players online at once. Admins aren't counted. Targets are the review's for a casual web game.

import { useEffect, useState } from "react";
import { Card, Stat, Table, db } from "./ui";

interface Cohort { day: string; accounts: number; movedIn: number; firstShift: number; job: number; d1: number; d1Due: boolean; d7: number; d7Due: boolean }
interface Daily { day: string; visits: number; signups: number; active: number; peak: number }
interface Report { today: string; cohorts: Cohort[]; daily: Daily[] }

const pct = (n: number, of: number) => (of > 0 ? Math.round((n / of) * 100) : 0);
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** D1 / D7 over the sign-up days that have had the chance (a cohort counts once its day has passed). */
function rate(cohorts: Cohort[], k: "d1" | "d7", from: number, to: number) {
  const due = cohorts.filter((c) => (k === "d1" ? c.d1Due : c.d7Due)).slice(from, to);
  const n = due.reduce((s, c) => s + c.accounts, 0);
  return { pct: pct(due.reduce((s, c) => s + c[k], 0), n), n };
}

export function Retention() {
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    void db().rpc("admin_retention", { p_days: 45 }).then(({ data, error: e }) => {
      if (e) setError(e.message.includes("admin_retention") ? "Run the retention migration (20270309000300) to see this." : e.message);
      else setR(data as Report);
    });
  }, []);
  if (error) return <Card title="📈 Retention"><p className="text-sm text-slate-500">{error}</p></Card>;
  if (!r) return <Card title="📈 Retention"><p className="text-sm text-slate-400">Loading…</p></Card>;

  // This week's sign-ups against the week before (by the days that are due).
  const d1Now = rate(r.cohorts, "d1", 0, 7), d1Before = rate(r.cohorts, "d1", 7, 14);
  const d7Now = rate(r.cohorts, "d7", 0, 7), d7Before = rate(r.cohorts, "d7", 7, 14);
  const week = r.daily.slice(0, 7);
  const visits = week.reduce((s, d) => s + d.visits, 0), signups = week.reduce((s, d) => s + d.signups, 0);
  const peak = Math.max(0, ...week.map((d) => d.peak));
  const recent = r.cohorts.slice(0, 14);
  const sum = (k: keyof Pick<Cohort, "accounts" | "movedIn" | "firstShift" | "job">) => recent.reduce((s, c) => s + c[k], 0);
  const vs = (a: { pct: number; n: number }, b: { pct: number; n: number }) => (b.n ? `${a.pct >= b.pct ? "▲" : "▼"} from ${b.pct}% the week before` : "no earlier week yet");

  return (
    <section className="space-y-3">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Day-1 return (7 days)" value={`${d1Now.pct}%`} hint={`Target 30%+ · ${vs(d1Now, d1Before)} · ${d1Now.n} players`} tone={d1Now.pct >= 30 ? "emerald" : "amber"} />
        <Stat label="Day-7 return (7 days)" value={d7Now.n ? `${d7Now.pct}%` : "—"} hint={`Target 10–15%+ · ${vs(d7Now, d7Before)} · ${d7Now.n} players`} tone={d7Now.pct >= 10 ? "emerald" : "amber"} />
        <Stat label="Visitor → sign-up (7 days)" value={`${pct(signups, visits)}%`} hint={`${signups} sign-ups from ${visits.toLocaleString()} visits`} tone="sky" />
        <Stat label="Peak real players online (7 days)" value={peak} hint="Most at once, admins not counted" tone="slate" />
      </div>

      <Card title="📉 First day, step by step (last 14 days of sign-ups)">
        {(() => {
          const steps: [string, number][] = [["Signed up", sum("accounts")], ["Moved in (finished onboarding)", sum("movedIn")], ["Worked a first shift", sum("firstShift")], ["Has a job", sum("job")]];
          const top = steps[0][1];
          return (
            <div className="space-y-2">
              {steps.map(([label, n], i) => (
                <div key={label}>
                  <div className="flex justify-between text-xs font-bold text-slate-700"><span>{label}</span><span>{n} · {pct(n, top)}%{i > 0 && steps[i - 1][1] > 0 ? ` (${pct(n, steps[i - 1][1])}% of the step before)` : ""}</span></div>
                  <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden"><div className="h-full bg-emerald-500 rounded-full" style={{ width: `${pct(n, top)}%` }} /></div>
                </div>
              ))}
              <p className="text-[11px] text-slate-400">The biggest drop is where new players get stuck.</p>
            </div>
          );
        })()}
      </Card>

      <Card title="🗓️ By sign-up day">
        <Table head={["Signed up", "Accounts", "Moved in", "First shift", "Job", "Back next day (D1)", "Back a week later (D7)"]} empty={!r.cohorts.length}>
          {r.cohorts.slice(0, 21).map((c) => (
            <tr key={c.day}>
              <td className="px-3 py-2 whitespace-nowrap font-bold">{shortDay(c.day)}</td>
              <td className="px-3 py-2">{c.accounts}</td>
              <td className="px-3 py-2">{c.movedIn}</td>
              <td className="px-3 py-2">{c.firstShift}</td>
              <td className="px-3 py-2">{c.job}</td>
              <td className="px-3 py-2">{c.d1Due ? `${c.d1} · ${pct(c.d1, c.accounts)}%` : <span className="text-slate-400">not yet</span>}</td>
              <td className="px-3 py-2">{c.d7Due ? `${c.d7} · ${pct(c.d7, c.accounts)}%` : <span className="text-slate-400">not yet</span>}</td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="📊 Day by day">
        <Table head={["Day", "Visits", "Sign-ups", "Active players", "Peak online"]} empty={!r.daily.length}>
          {r.daily.slice(0, 21).map((d) => (
            <tr key={d.day}>
              <td className="px-3 py-2 whitespace-nowrap font-bold">{shortDay(d.day)}</td>
              <td className="px-3 py-2">{d.visits.toLocaleString()}</td>
              <td className="px-3 py-2">{d.signups}</td>
              <td className="px-3 py-2">{d.active}</td>
              <td className="px-3 py-2">{d.peak || <span className="text-slate-400">—</span>}</td>
            </tr>
          ))}
        </Table>
      </Card>
    </section>
  );
}
