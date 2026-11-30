"use client";

// Creators & designs (engagement Phase 5): creator codes (F-11) and what each creator has earned from their supporters'
// real-money spending, with payouts recorded here; and players' name-tag designs waiting for review (R-12).

import { useCallback, useEffect, useState } from "react";
import { Page, Card, Table, Button, act, aed, db, when } from "./ui";

interface Creator { user: string; username: string; codes: string[]; supporters: number; earned: number; paid: number }
interface Design { id: string; name: string; look: { bg: string; fg: string }; status: string; creator: string; at: string }

export function Creators() {
  const [creators, setCreators] = useState<Creator[] | null>(null);
  const [designs, setDesigns] = useState<Design[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [user, setUser] = useState(""), [code, setCode] = useState("");
  const load = useCallback(() => {
    void db().rpc("admin_creators").then(({ data, error }) => { setCreators((data as Creator[]) ?? []); if (error) setMsg(error.message); });
    void db().rpc("admin_designs").then(({ data }) => setDesigns((data as Design[]) ?? []));
  }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

  return (
    <Page title="Creators & designs" subtitle="Creator codes and payouts, and player-made name tags waiting for review">
      {msg && <p className="text-sm font-bold text-rose-600">{msg}</p>}
      <Card title="Add a creator code">
        <div className="flex flex-wrap gap-2 items-center">
          <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Player username" className="h-9 rounded-xl border border-slate-200 px-3 text-sm" />
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="code (a-z, 0-9, _)" className="h-9 rounded-xl border border-slate-200 px-3 text-sm" />
          <Button disabled={!user || !code} onClick={async () => { setMsg(await act(() => db().rpc("admin_add_creator_code", { p_username: user, p_code: code })) ?? "Code added."); setUser(""); setCode(""); load(); }}>Add</Button>
        </div>
        <p className="mt-2 text-xs text-slate-500">Creators earn a share of what their supporters pay in real money after entering the code. Pay them by bank transfer, then record it here.</p>
      </Card>
      <Table head={["Creator", "Codes", "Supporters", "Earned", "Paid", "Owed", ""]} empty={creators?.length === 0}>
        {(creators ?? []).map((c) => {
          const owed = Number(c.earned) - Number(c.paid);
          return (
            <tr key={c.user} className="border-t border-slate-100">
              <td className="px-3 py-2 font-bold">@{c.username}</td>
              <td className="px-3 py-2">{c.codes.join(", ")}</td>
              <td className="px-3 py-2">{c.supporters}</td>
              <td className="px-3 py-2">{aed(c.earned)}</td>
              <td className="px-3 py-2">{aed(c.paid)}</td>
              <td className="px-3 py-2 font-black">{aed(owed)}</td>
              <td className="px-3 py-2">
                {owed > 0 && <Button tone="secondary" onClick={async () => {
                  const note = window.prompt(`Record a payout of ${aed(owed)} to @${c.username}: bank reference?`);
                  if (note === null) return;
                  setMsg(await act(() => db().rpc("admin_creator_payout", { p_user: c.user, p_amount: owed, p_note: note })) ?? "Payout recorded."); load();
                }}>Record payout</Button>}
              </td>
            </tr>
          );
        })}
      </Table>

      <PurchaseLocks />

      <Card title="Name-tag designs">
        {!designs ? <p className="text-sm text-slate-500">Loading…</p> : !designs.length ? <p className="text-sm text-slate-500">No designs yet.</p> : (
          <ul className="space-y-2">
            {designs.map((d) => (
              <li key={d.id} className="flex items-center gap-3 text-sm">
                <span className="rounded-full px-3 py-1 font-black" style={{ background: d.look.bg, color: d.look.fg }}>{d.name}</span>
                <span className="flex-1 text-slate-500">by @{d.creator} · {when(d.at)} · {d.status}</span>
                {d.status === "pending" && <>
                  <Button onClick={async () => { setMsg(await act(() => db().rpc("admin_review_design", { p_id: d.id, p_approve: true })) ?? "Approved: it's in the Store."); load(); }}>Approve</Button>
                  <Button tone="danger" onClick={async () => { setMsg(await act(() => db().rpc("admin_review_design", { p_id: d.id, p_approve: false })) ?? "Rejected."); load(); }}>Reject</Button>
                </>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Page>
  );
}

/** Pause purchases on an account (after a chargeback, S-10), and lift it again. */
function PurchaseLocks() {
  const [rows, setRows] = useState<Array<{ username: string; reason: string | null; at: string }> | null>(null);
  const [user, setUser] = useState(""), [reason, setReason] = useState("chargeback");
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(() => { void db().rpc("admin_purchase_locks").then(({ data }) => setRows((data as typeof rows) ?? [])); }, []);
  useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);
  return (
    <Card title="Paused purchases (chargebacks)">
      <div className="flex flex-wrap gap-2 items-center">
        <input value={user} onChange={(e) => setUser(e.target.value)} placeholder="Player username" className="h-9 rounded-xl border border-slate-200 px-3 text-sm" />
        <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" className="h-9 rounded-xl border border-slate-200 px-3 text-sm" />
        <Button tone="danger" disabled={!user} onClick={async () => { setMsg(await act(() => db().rpc("admin_lock_purchases", { p_username: user, p_lock: true, p_reason: reason })) ?? "Purchases paused."); load(); }}>Pause purchases</Button>
      </div>
      {msg && <p className="mt-2 text-xs font-bold text-slate-600">{msg}</p>}
      <ul className="mt-3 space-y-1 text-sm">
        {(rows ?? []).map((r) => (
          <li key={r.username} className="flex items-center gap-2">
            <span className="flex-1">@{r.username} · {r.reason} · {when(r.at)}</span>
            <Button tone="secondary" onClick={async () => { setMsg(await act(() => db().rpc("admin_lock_purchases", { p_username: r.username, p_lock: false, p_reason: null })) ?? "Purchases allowed again."); load(); }}>Lift</Button>
          </li>
        ))}
        {rows?.length === 0 && <li className="text-slate-500">No accounts paused.</li>}
      </ul>
    </Card>
  );
}
