"use client";

// Party crashes (M-7) and shields (M-8): once a day you can crash a friend's party and take a small share of their game
// AED (2% of their cash, capped). A shield blocks it; you get one back every day, up to 3. The crashed friend sees who did
// it and can crash back.

import { sendPushNotification } from "@/lib/push/client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useCitizen } from "@/lib/citizenStore";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { ModalPortal } from "@/components/ui/modal-portal";
import { CRASH, crashPlayer, loadCrashes, seenCrashes, type MyCrashes } from "@/lib/playloops";
import { gameAudio } from "@/utils/gameAudio";

export function CrashButton({ id, username }: { id: string; username: string }) {
  const me = useCitizen().citizen?.username ?? "someone";
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!window.confirm(`Crash @${username}'s party? If they have no shield up, you take ${CRASH.pctOfCash}% of their cash (up to AED ${CRASH.maxAed.toLocaleString()}). They'll see it was you.`)) return;
    setBusy(true);
    const r = await crashPlayer(id);
    setBusy(false);
    if (r.error || !r.data) return setMsg({ ok: false, text: r.error ?? "Couldn't crash it." });
    gameAudio.playCoinSound();
    void sendPushNotification(id, { title: r.data.shielded ? "🛡️ Your shield blocked a party crash" : "🥧 Your party got crashed!",
      body: r.data.shielded ? `@${me} tried to crash your party. Your security turned them away.` : `@${me} crashed your party${r.data.amount ? ` and took AED ${r.data.amount.toLocaleString()}` : ""}. Crash back?`,
      url: `/u/${me}`, tag: `eng-crash-${me}` });
    setMsg(r.data.shielded ? { ok: false, text: `🛡️ @${username}'s security turned you away. Their shield blocked it.` }
      : { ok: true, text: r.data.amount > 0 ? `🎉 You crashed @${username}'s party and took AED ${r.data.amount.toLocaleString()}!` : `🎉 You crashed @${username}'s party, but their wallet was empty.` });
  };
  return (
    <div className="pt-1 space-y-1.5">
      <button onClick={() => void go()} disabled={busy} className="w-full h-11 rounded-2xl bg-gradient-to-r from-orange-500 to-rose-600 text-white font-black text-sm disabled:opacity-60">
        🥧 Crash their party
      </button>
      {msg && <p className={`text-xs font-bold ${msg.ok ? "text-emerald-300" : "text-amber-200"}`}>{msg.text}</p>}
    </div>
  );
}

/** Tells you who crashed your party (or bounced off your shield), with a crash-back link. */
export function CrashInboxHost() {
  const { citizen } = useCitizen();
  const [c, setC] = useState<MyCrashes | null>(null);
  useEffect(() => {
    if (!citizen?.id) return;
    let live = true;
    const check = () => void loadCrashes().then((r) => { if (live && r.data) setC(r.data); });
    const first = setTimeout(check, 6000);
    const every = setInterval(check, 120_000);
    return () => { live = false; clearTimeout(first); clearInterval(every); };
  }, [citizen?.id]);
  const turn = usePopupTurn("crash-inbox", !!c?.new.length, POPUP.live);
  if (!turn || !c) return null;
  const close = () => { void seenCrashes(); setC({ ...c, new: [] }); };
  const lost = c.new.filter((x) => !x.shielded).reduce((n, x) => n + Number(x.amount), 0);
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[231] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Your party was crashed">
        <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={close} aria-hidden />
        <div className="relative w-full sm:max-w-md rounded-t-[2rem] sm:rounded-[2rem] bg-white text-slate-900 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 shadow-2xl">
          <p className="text-5xl text-center">🥧</p>
          <h2 className="text-2xl font-black text-center">{lost > 0 ? `Your party got crashed!` : "Your security held!"}</h2>
          <ul className="space-y-1.5">
            {c.new.map((x) => (
              <li key={x.id} className="flex items-center gap-2 rounded-2xl bg-slate-50 p-2.5 text-sm">
                <span className="flex-1"><b>@{x.from}</b> {x.shielded ? "tried to crash it: your 🛡️ shield blocked them." : `crashed it and took AED ${Number(x.amount).toLocaleString()}.`}</span>
                <Link href={`/u/${x.from}`} onClick={close} className="h-9 px-3 rounded-full bg-rose-500 text-white text-xs font-black flex items-center">Crash back</Link>
              </li>
            ))}
          </ul>
          <p className="text-xs text-slate-500 text-center">🛡️ Shields up: {c.shields}/{c.shieldCap}. You get one back every day.</p>
          <button onClick={close} className="w-full h-12 rounded-2xl bg-slate-900 text-white font-black">OK</button>
        </div>
      </div>
    </ModalPortal>
  );
}
