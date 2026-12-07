"use client";

// Push notifications from the back office (/admin/push): announce an update from src/data/updates.json with one
// click (each only once), or write your own. Send to everyone, players seen in the last 14 days, or only your own
// devices as a test. api/admin/push sends; public.admin_push_start checks you're an admin and logs it.

import { useEffect, useState } from "react";
import { Page, Card, Stat, Table, Button, db, when, useRows } from "./ui";
import UPDATES from "@/data/updates.json";

type Audience = "all" | "active" | "me";
interface Reach { all: number; allPlayers: number; active: number; me: number }
interface Row { id: number; title: string; body: string; audience: Audience; update_id: string | null; devices: number; sent: number | null; failed: number | null; created_at: string }

const WHO: Record<Audience, string> = { all: "Everyone", active: "Seen in the last 14 days", me: "Only my devices (test)" };

/** The hour in Dubai, to warn before waking people up. */
const dubaiHour = () => Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Dubai" }).format(new Date()));

export function PushAdmin() {
  const [reach, setReach] = useState<Reach | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [url, setUrl] = useState("/home");
  const [audience, setAudience] = useState<Audience>("me");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const { rows, reload } = useRows<Row>(() => db().from("push_broadcasts").select("*").order("created_at", { ascending: false }).limit(50));

  useEffect(() => { void db().rpc("admin_push_reach").then(({ data }) => setReach(data as Reach)); }, [rows]);

  const announced = new Set((rows ?? []).filter((r) => r.update_id && r.audience !== "me").map((r) => r.update_id));
  const tested = new Set((rows ?? []).filter((r) => r.update_id && r.audience === "me").map((r) => r.update_id));

  const send = async (who: Audience, payload: { updateId?: string; title?: string; body?: string; url?: string }, label: string) => {
    if (who !== "me") {
      const n = who === "all" ? reach?.all : reach?.active;
      const h = dubaiHour();
      const night = h >= 23 || h < 8 ? `\n\nIt's ${h}:00 in Dubai: this will wake people up.` : "";
      if (!confirm(`Send "${label}" to ${WHO[who].toLowerCase()} (${n ?? "?"} devices)? This can't be undone.${night}`)) return;
    }
    setBusy(true); setMsg(null);
    const res = await fetch("/api/admin/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ audience: who, ...payload }) });
    const j = await res.json().catch(() => ({ error: "Could not send" }));
    setBusy(false);
    setMsg(res.ok ? { ok: true, text: `Sent to ${j.sent} of ${j.devices} devices${j.failed ? ` (${j.failed} failed${j.gone ? `, ${j.gone} old devices removed` : ""})` : ""}.` } : { ok: false, text: j.error });
    reload();
  };

  return (
    <Page title="Push notifications" subtitle="Reaches players who turned on notifications on their phone. Each update can be sent to players once.">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Devices" value={reach?.all ?? "—"} hint="with notifications on" />
        <Stat label="Players" value={reach?.allPlayers ?? "—"} hint="with at least one device" />
        <Stat label="Seen in 14 days" value={reach?.active ?? "—"} hint="devices" tone="sky" />
        <Stat label="Your devices" value={reach?.me ?? "—"} hint={reach?.me ? "for tests" : "turn on notifications in the app to test"} tone={reach?.me ? "emerald" : "amber"} />
      </div>
      {msg && <p className={`text-sm font-bold ${msg.ok ? "text-emerald-700" : "text-rose-600"}`}>{msg.text}</p>}

      <Card title="What's new: announce an update">
        <p className="text-xs text-slate-500 mb-3">From src/data/updates.json, one per change players will notice. Test it on your phone first, then send it to everyone.</p>
        <div className="space-y-2">
          {UPDATES.updates.map((u) => (
            <div key={u.id} className="flex items-start gap-3 rounded-xl border border-slate-200 p-3">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-black text-slate-900">{u.title}</div>
                <div className="text-xs text-slate-600">{u.body}</div>
                <div className="text-[11px] text-slate-400 mt-1">{u.date} · opens {u.url}</div>
              </div>
              <div className="flex flex-col gap-1.5 shrink-0">
                {announced.has(u.id) ? <span className="text-xs font-bold text-emerald-700 px-2 py-2">✓ Sent</span> : (
                  <>
                    <Button tone="secondary" disabled={busy} onClick={() => send("me", { updateId: u.id }, u.title)}>{tested.has(u.id) ? "Test again" : "Test on my phone"}</Button>
                    <Button disabled={busy} onClick={() => send("all", { updateId: u.id }, u.title)}>Send to everyone</Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card title="Write a notification">
        <div className="grid gap-3 max-w-xl">
          <label className="text-xs font-bold text-slate-600">Title <span className="text-slate-400">({title.length}/80)</span>
            <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="🎉 Weekend party at the Marina" className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-bold text-slate-600">Message <span className="text-slate-400">({body.length}/240)</span>
            <textarea value={body} maxLength={240} rows={3} onChange={(e) => setBody(e.target.value)} placeholder="Double coins on every party tonight from 8pm. Tap to join." className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900" />
          </label>
          <label className="text-xs font-bold text-slate-600">Opens this page when tapped
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="/home" className="mt-1 w-full h-10 px-3 rounded-xl border border-slate-300 text-sm text-slate-900" />
          </label>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(WHO) as Audience[]).map((a) => (
              <button key={a} onClick={() => setAudience(a)} className={`h-9 px-3 rounded-xl text-xs font-bold ring-1 ${audience === a ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-700 ring-slate-300"}`}>
                {WHO[a]}{reach ? ` · ${a === "all" ? reach.all : a === "active" ? reach.active : reach.me}` : ""}
              </button>
            ))}
          </div>
          {/* Preview, roughly as a phone shows it. */}
          {(title || body) && (
            <div className="rounded-2xl bg-slate-100 p-3 flex gap-3 items-start">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/icon-192.png" alt="" className="w-9 h-9 rounded-lg" />
              <div className="min-w-0"><div className="text-sm font-bold text-slate-900">{title || "Title"}</div><div className="text-xs text-slate-600 line-clamp-3">{body || "Message"}</div></div>
            </div>
          )}
          <div>
            <Button disabled={busy || !title.trim() || !body.trim()} tone={audience === "me" ? "secondary" : "primary"} onClick={() => send(audience, { title, body, url }, title)}>
              {busy ? "Sending…" : audience === "me" ? "Send test to my devices" : `Send to ${WHO[audience].toLowerCase()}`}
            </Button>
          </div>
        </div>
      </Card>

      <h2 className="text-sm font-black text-slate-900">Sent</h2>
      <Table head={["When", "Notification", "To", "Devices", "Delivered", "Failed"]} empty={rows?.length === 0}>
        {(rows ?? []).map((r) => (
          <tr key={r.id}>
            <td className="px-3 py-2 whitespace-nowrap text-xs">{when(r.created_at)}</td>
            <td className="px-3 py-2"><div className="font-bold">{r.title}</div><div className="text-xs text-slate-500">{r.body}</div></td>
            <td className="px-3 py-2 text-xs whitespace-nowrap">{WHO[r.audience]}</td>
            <td className="px-3 py-2">{r.devices}</td>
            <td className="px-3 py-2">{r.sent ?? "…"}</td>
            <td className="px-3 py-2">{r.failed ?? "…"}</td>
          </tr>
        ))}
      </Table>
    </Page>
  );
}
