"use client";

// "Who invited you?" during sign-up: the friend whose link brought you gets the credit (their invite rewards and the
// invite draw), even if their link was opened in another browser or app and didn't come with you. Saved like a link's
// invite (dl_ref) and recorded once your profile exists (LifeHub).

import { useEffect, useState } from "react";

export function InvitedBy() {
  const [saved, setSaved] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { try { setSaved(localStorage.getItem("dl_ref")); } catch { /* blocked */ } }, 0);
    return () => clearTimeout(t);
  }, []);

  if (saved) return <p className="rounded-2xl bg-emerald-50 text-emerald-800 px-3 py-2 text-xs font-bold">🤝 Invited by @{saved}: they get the credit.</p>;
  const save = () => {
    const u = name.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(u)) { setError(true); return; }
    try { localStorage.setItem("dl_ref", u); localStorage.removeItem("dl_ref_tries"); } catch { /* blocked */ }
    setSaved(u);
  };
  return (
    <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-2">
      <p className="text-xs font-black text-slate-700">Did a friend invite you? <span className="font-medium text-slate-500">(optional)</span></p>
      <div className="flex gap-2">
        <input value={name} onChange={(e) => { setName(e.target.value); setError(false); }} placeholder="@their_username" autoCapitalize="none" autoCorrect="off"
          className="flex-1 min-w-0 h-10 rounded-xl border border-slate-300 px-3 text-sm text-slate-900" />
        <button onClick={save} disabled={!name.trim()} className="h-10 px-4 rounded-xl bg-slate-900 text-white text-xs font-black disabled:opacity-40">Add</button>
      </div>
      {error && <p className="text-[11px] font-bold text-rose-600">That doesn&apos;t look like a username (letters, numbers and _).</p>}
    </div>
  );
}
