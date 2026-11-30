"use client";

// Saved outfits (engagement, R-1): 5 slots free, more for Gems (up to 10). Save what you're trying on, or put a saved
// outfit back on in one tap. Shown in the wardrobe above the Save button.

import { useMoney } from "@/lib/money";
import { useCallback, useEffect, useState } from "react";
import type { AvatarLookProps } from "@/components/avatar/roster";
import { buyLookSlot, deleteLook, loadLooks, saveLook, type SavedLook } from "@/lib/playloops";

export function OutfitSlots({ look, worn, onApply }: { look: AvatarLookProps; worn: string[]; onApply: (look: AvatarLookProps, worn: string[]) => void }) {
  const money = useMoney();
  const [st, setSt] = useState<{ slots: number; max: number; slotGems: number; looks: SavedLook[] } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => setSt((await loadLooks()).data), []);
  useEffect(() => { const t = setTimeout(() => void load(), 0); return () => clearTimeout(t); }, [load]);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(null), 2500); return () => clearTimeout(t); }, [msg]);
  if (!st) return null;
  const at = (slot: number) => st.looks.find((l) => l.slot === slot);
  return (
    <div className="px-4 sm:px-5 pt-3 border-t border-white/10">
      <div className="flex items-center justify-between mb-1.5">
        <p className="text-[11px] font-black uppercase tracking-wider text-slate-400">My outfits</p>
        {msg && <p className="text-[11px] font-bold text-emerald-300">{msg}</p>}
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {Array.from({ length: st.slots }, (_, slot) => {
          const l = at(slot);
          return l ? (
            <span key={slot} className="shrink-0 flex items-center rounded-xl bg-white/10 text-white text-[11px] font-bold">
              <button type="button" onClick={() => { onApply(l.look, l.worn); setMsg(`Wearing ${l.name}`); }} className="px-2.5 py-1.5">👗 {l.name}</button>
              <button type="button" aria-label={`Save over ${l.name}`} onClick={async () => { const r = await saveLook(slot, l.name, look, worn); setMsg(r.error ?? `Saved over ${l.name}`); void load(); }} className="px-1.5 py-1.5 text-slate-400">💾</button>
              <button type="button" aria-label={`Delete ${l.name}`} onClick={async () => { await deleteLook(slot); void load(); }} className="pr-2 py-1.5 text-slate-500">✕</button>
            </span>
          ) : (
            <button key={slot} type="button" onClick={async () => {
              const name = window.prompt("Name this outfit", `Outfit ${slot + 1}`);
              if (name === null) return;
              const r = await saveLook(slot, name, look, worn); setMsg(r.error ?? "Outfit saved"); void load();
            }} className="shrink-0 rounded-xl border border-dashed border-white/20 text-slate-400 text-[11px] font-bold px-3 py-1.5">+ Save this</button>
          );
        })}
        {st.slots < st.max && (
          <button type="button" onClick={async () => { const r = await buyLookSlot(); setMsg(r.error ?? "New slot added"); void load(); }}
            className="shrink-0 rounded-xl bg-fuchsia-500/20 text-fuchsia-200 text-[11px] font-black px-3 py-1.5">+1 slot · {money(st.slotGems)}</button>
        )}
      </div>
    </div>
  );
}
