"use client";

// "Verify your email · get AED 5,000" (owner, 2026-12-11): almost nobody verified, and a verified email is what the
// real-money draw, invite rewards and password resets rely on. Never during sign-up or the first day (playing never
// needs it): from day 2, on the map or at home, it waits its turn like every popup (lib/popups) and asks again every
// few days until the email is verified. The reward: src/data/life/verify-email.json (verify_reward_rule()).

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useCitizen } from "@/lib/citizenStore";
import { isFirstDay } from "@/lib/firstDay";
import { claimVerifyReward, emailStatus, sendVerification, type EmailStatus } from "@/lib/email";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { ModalPortal } from "@/components/ui/modal-portal";
import { gameAudio } from "@/utils/gameAudio";
import VERIFY from "@/data/life/verify-email.json";
import { useServerHas } from "@/lib/serverReady";

const ASKED = (id: string) => `dl_verify_asked:${id}`;
const AGAIN_MS = 3 * 86_400_000;
let statusCache: { id: string; st: EmailStatus } | null = null;

export function VerifyEmailCard() {
  const { citizen } = useCitizen();
  const path = usePathname() ?? "";
  const id = citizen?.id;
  const [st, setSt] = useState<EmailStatus | null>(null);
  const [hidden, setHidden] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const here = /^\/(home|explore)\b/.test(path);
  // Only once the database pays the reward (lib/serverReady).
  const ready = useServerHas("verify");
  const due = ready && !!id && !isFirstDay(citizen) && here;
  useEffect(() => {
    if (!due || !id) return;
    let last = 0;
    try { last = Number(localStorage.getItem(ASKED(id)) ?? 0); } catch { /* storage blocked */ }
    if (last && Date.now() - last < AGAIN_MS) return;
    if (statusCache?.id === id) { const t = setTimeout(() => setSt(statusCache!.st), 0); return () => clearTimeout(t); }
    void emailStatus().then((s) => { if (s) { statusCache = { id, st: s }; setSt(s); } });
  }, [due, id]);
  // Not verified yet, or verified with the reward still to collect.
  const want = due && !hidden && !!st && !!st.email && !st.rewarded && !(st.verified && note?.ok);
  const turn = usePopupTurn("verify-email", want, POPUP.daily);
  // Asked once it's on screen, not while it waits.
  useEffect(() => { if (turn && id) { try { localStorage.setItem(ASKED(id), String(Date.now())); } catch { /* storage blocked */ } } }, [turn, id]);
  if (!turn || !st) return null;

  const reward = st.reward ?? VERIFY.aed;
  const collect = async () => {
    setBusy(true);
    const r = await claimVerifyReward();
    setBusy(false);
    setNote(r);
    if (r.ok) { gameAudio.playCoinSound(); statusCache = null; setTimeout(() => setHidden(true), 1500); }
  };
  if (st.verified) {
    return (
      <ModalPortal>
        <div className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Collect your reward">
          <div className="w-full sm:max-w-sm rounded-[2rem] bg-white text-slate-900 p-6 text-center space-y-3 shadow-2xl">
            <p className="text-5xl">✅</p>
            <h2 className="text-2xl font-black leading-tight">Email verified · AED {reward.toLocaleString()} for you</h2>
            <p className="text-sm text-slate-600">Thanks for verifying <b className="text-slate-900 break-all">{st.email}</b>. Your reward is waiting.</p>
            {note && <p className={`rounded-2xl p-3 text-sm font-bold ${note.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{note.text}</p>}
            {!note?.ok && <button onClick={() => void collect()} disabled={busy} className="w-full h-12 rounded-2xl bg-emerald-600 text-white font-black disabled:opacity-60">{busy ? "Paying…" : `Collect AED ${reward.toLocaleString()}`}</button>}
            <button onClick={() => setHidden(true)} className="w-full h-10 text-sm font-bold text-slate-500">{note?.ok ? "Close" : "Later"}</button>
          </div>
        </div>
      </ModalPortal>
    );
  }
  const send = async () => {
    setBusy(true);
    const r = await sendVerification();
    setBusy(false);
    setNote(r);
    if (r.ok) gameAudio.playConfirmSound();
  };
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-3" role="dialog" aria-modal="true" aria-label="Verify your email">
        <div className="w-full sm:max-w-sm rounded-[2rem] bg-white text-slate-900 p-6 text-center space-y-3 shadow-2xl">
          <p className="text-5xl">📧</p>
          <h2 className="text-2xl font-black leading-tight">Verify your email · get AED {reward.toLocaleString()}</h2>
          <p className="text-sm text-slate-600">
            Tap the link we email to <b className="text-slate-900 break-all">{st.email}</b> and AED {reward.toLocaleString()} lands in your wallet.
            It also keeps your account safe, lets you reset your password, and lets you win the real-money draw and invite rewards.
          </p>
          {note ? (
            <p className={`rounded-2xl p-3 text-sm font-bold ${note.ok ? "bg-emerald-50 text-emerald-800" : "bg-rose-50 text-rose-700"}`}>{note.text}</p>
          ) : null}
          <button onClick={() => void send()} disabled={busy} className="w-full h-12 rounded-2xl bg-emerald-600 text-white font-black disabled:opacity-60">
            {busy ? "Sending…" : note?.ok ? "Send it again" : st.sentAt ? "Send me a new link" : "Send me the link"}
          </button>
          <p className="text-xs text-slate-500">📥 Can&apos;t see it? Look in your spam or promotions folder, and mark it &ldquo;not spam&rdquo;. It comes from noreply@mydubailife.app.</p>
          <button onClick={() => { gameAudio.playClickSound(); setHidden(true); }} className="w-full h-10 text-sm font-bold text-slate-500">Later</button>
        </div>
      </div>
    </ModalPortal>
  );
}
