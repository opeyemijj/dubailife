"use client";

// The Gram inbox (opened from the bell on Gram, or /gram?inbox=requests): friend requests waiting for you, each with
// Accept and Reject, and your Gram notifications (who followed you, liked or commented). See lib/gramInbox.ts.

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import { presetFor, rosterThumb, type AvatarLookProps } from "@/components/avatar/roster";
import { contacts, type Contact } from "@/lib/messages";
import { markSocialRead, myNotices, noticeText, type SocialNotice } from "@/lib/social";
import { acceptRequest, inboxChanged, pendingRequests, rejectRequest, type FriendRequest } from "@/lib/gramInbox";
import { ago } from "@/lib/cityFeed";
import { gameAudio } from "@/utils/gameAudio";

export type InboxTab = "requests" | "notices";

function Face({ look, size = 44 }: { look?: AvatarLookProps | null; size?: number }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={rosterThumb(presetFor(look ?? { gender: "woman" }))} alt="" width={size} height={size}
      className="rounded-full object-cover object-top bg-slate-700 shrink-0" style={{ width: size, height: size }} />
  );
}

export function GramInbox({ me, myUsername, start, onClose }: { me: string; myUsername?: string; start?: InboxTab; onClose: () => void }) {
  const [tab, setTab] = useState<InboxTab | null>(start ?? null);
  const [requests, setRequests] = useState<(FriendRequest & { who?: Contact })[] | null>(null);
  const [notices, setNotices] = useState<SocialNotice[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [onlyFollows, setOnlyFollows] = useState(false);
  const [done, setDone] = useState<Record<string, "accepted" | "rejected">>({});

  useEffect(() => {
    let live = true;
    void (async () => {
      const [reqs, n] = await Promise.all([pendingRequests(me), myNotices()]);
      const who = await contacts(reqs.map((r) => r.userId));
      if (!live) return;
      setRequests(reqs.map((r) => ({ ...r, who: who.get(r.userId) })));
      setNotices(n.data ?? []);
      // Opens on requests when there are any, otherwise on notifications.
      setTab((t) => t ?? (reqs.length ? "requests" : "notices"));
    })();
    return () => { live = false; };
  }, [me]);

  // Seeing the notifications marks them read (the unread ones stay highlighted until you close).
  useEffect(() => {
    if (tab !== "notices" || !notices?.some((n) => !n.read)) return;
    void markSocialRead().then(inboxChanged);
  }, [tab, notices]);

  const answer = async (r: FriendRequest, accept: boolean) => {
    gameAudio.playClickSound();
    setBusy(r.userId);
    const ok = accept ? await acceptRequest(me, myUsername, r.userId) : await rejectRequest(me, r.userId);
    setBusy(null);
    if (ok) setDone((d) => ({ ...d, [r.userId]: accept ? "accepted" : "rejected" }));
  };

  const waiting = (requests ?? []).filter((r) => !done[r.userId]).length;
  const unread = (notices ?? []).filter((n) => !n.read).length;
  const followers = (notices ?? []).filter((n) => n.kind === "follow");

  return (
    <div className="fixed inset-0 z-[180] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Gram inbox">
      <div className="absolute inset-0 bg-slate-950/70" onClick={onClose} aria-hidden />
      <div className="relative w-full sm:max-w-md max-h-[88dvh] flex flex-col bg-slate-900 text-white border border-white/10 rounded-t-[28px] sm:rounded-[28px] pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-3 p-4 pb-3">
          <h2 className="text-xl font-black flex-1">Inbox</h2>
          <button onClick={onClose} className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center" aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <div className="mx-4 grid grid-cols-2 gap-1 rounded-2xl bg-white/5 p-1" role="tablist">
          {([["requests", "Friend requests", waiting], ["notices", "Notifications", unread]] as const).map(([id, label, n]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
              className={`h-10 rounded-xl text-sm font-black flex items-center justify-center gap-1.5 ${tab === id ? "bg-fuchsia-500" : "text-white/60"}`}>
              {label}
              {n > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[11px] flex items-center justify-center">{n}</span>}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {tab === "requests" && (requests === null ? <p className="text-center text-white/60 py-8">Loading…</p>
            : requests.length === 0 ? (
              <div className="text-center py-8 space-y-2">
                <p className="text-4xl">🤝</p>
                <p className="font-black">No friend requests right now</p>
                <p className="text-sm text-white/60">When someone asks to be your friend, it shows here for you to accept or reject.</p>
              </div>
            ) : requests.map((r) => {
              const name = r.who?.username ?? "someone";
              const state = done[r.userId];
              return (
                <div key={r.userId} className="flex items-center gap-3 rounded-2xl bg-white/[0.06] border border-white/10 p-3">
                  <Link href={`/u/${name}`} aria-label={`@${name}'s profile`}><Face look={r.who?.look} /></Link>
                  <div className="flex-1 min-w-0">
                    <Link href={`/u/${name}`} className="block text-sm font-black text-fuchsia-300 truncate">@{name}</Link>
                    <p className="text-xs text-white/60">{state === "accepted" ? "You're friends now 🎉" : state === "rejected" ? "Request rejected" : `Wants to be friends · ${ago(r.at)}`}</p>
                  </div>
                  {!state && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button disabled={busy === r.userId} onClick={() => void answer(r, true)} aria-label={`Accept @${name}`}
                        className="h-9 px-3 rounded-full bg-emerald-500 text-white text-xs font-black flex items-center gap-1 disabled:opacity-50 active:scale-95"><Check className="w-3.5 h-3.5" /> Accept</button>
                      <button disabled={busy === r.userId} onClick={() => void answer(r, false)} aria-label={`Reject @${name}`}
                        className="h-9 px-3 rounded-full bg-white/10 text-white text-xs font-black disabled:opacity-50 active:scale-95">Reject</button>
                    </div>
                  )}
                  {state === "accepted" && <Link href={`/u/${name}`} className="h-9 px-3 rounded-full bg-white text-slate-950 text-xs font-black flex items-center shrink-0">Profile</Link>}
                </div>
              );
            }))}

          {tab === "notices" && (notices === null ? <p className="text-center text-white/60 py-8">Loading…</p>
            : notices.length === 0 ? (
              <div className="text-center py-8 space-y-2">
                <p className="text-4xl">🔔</p>
                <p className="font-black">Nothing yet</p>
                <p className="text-sm text-white/60">New followers, likes, comments and mentions on Gram show up here.</p>
              </div>
            ) : (
              <>
                <div className="flex gap-1.5">
                  {([[false, "All"], [true, `New followers${followers.length ? ` (${followers.length})` : ""}`]] as const).map(([v, label]) => (
                    <button key={label} onClick={() => setOnlyFollows(v)} aria-pressed={onlyFollows === v}
                      className={`h-8 px-3 rounded-full text-xs font-black ${onlyFollows === v ? "bg-white text-slate-950" : "bg-white/10 text-white/70"}`}>{label}</button>
                  ))}
                </div>
                {onlyFollows && followers.length === 0 && <p className="text-sm text-white/60 text-center py-6">No new followers yet.</p>}
                {(onlyFollows ? followers : notices).map((n) => {
                  const t = noticeText(n);
                  const href = n.kind === "follow" ? `/u/${n.actor.username}` : n.postId ? `/gram?post=${n.postId}` : `/u/${n.actor.username}`;
                  return (
                    <Link key={n.id} href={href} onClick={onClose}
                      className={`flex items-center gap-3 rounded-2xl border p-3 ${n.read ? "bg-white/[0.04] border-white/10" : "bg-fuchsia-500/10 border-fuchsia-400/30"}`}>
                      <span className="relative"><Face look={n.actor.look} size={40} /><span className="absolute -bottom-1 -right-1 text-base leading-none">{t.icon}</span></span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm font-bold line-clamp-2">{t.text}</span>
                        <span className="block text-xs text-white/45">{ago(n.at)}</span>
                      </span>
                      {n.kind === "follow" && <span className="h-8 px-3 rounded-full bg-white/10 text-xs font-black flex items-center shrink-0">View</span>}
                    </Link>
                  );
                })}
              </>
            ))}
        </div>
      </div>
    </div>
  );
}
