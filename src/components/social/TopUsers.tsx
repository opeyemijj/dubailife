"use client";

// People to meet: this week's top users (never empty: last week's when this week has nobody yet), the richest, Big
// Givers, and who's online and available to chat right now. Each with Add friend and Message. Shown as a page
// (/top), and by itself as the first thing a player sees: on a new player's first arrival home, at each player's
// first visit of the week, and when they're back after a week away (TopUsersWelcome).

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, MessageCircle, UserPlus, X } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { isNewCitizen, useCitizen } from "@/lib/citizenStore";
import { presetFor, rosterThumb, type AvatarLookProps } from "@/components/avatar/roster";
import { shortAed } from "@/lib/cityFeed";
import { getPlace } from "@/lib/city/places";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { gameAudio } from "@/utils/gameAudio";
import { ModalPortal } from "@/components/ui/modal-portal";
import { checkRewardsNow } from "@/components/social/RewardCelebration";
import { tagStyle, usePlayerStyles } from "@/lib/gems";
import { cosmeticName, frameColour } from "@/lib/seasons";

export type TopTab = "week" | "rich" | "givers" | "online";
type FriendStatus = "friends" | "requested" | "incoming" | null;
interface TopRow {
  id: string; username: string; look?: AvatarLookProps | null; friend?: FriendStatus;
  score?: number; hosted?: number; guests?: number; spaces?: number; listeners?: number; wins?: number; invited?: number; gave?: number;
  total?: number; gifts?: number; drops?: number;
  /** Which week they're on the list for: this_week, last_week, weeks_ago:N, month, ever, or active (filling up). */
  period?: string; placeId?: string | null;
  /** On the chat tab when nobody's online this minute: when they were last in the game. */
  lastSeen?: string | null;
}

const RPC: Record<TopTab, string> = { week: "top_users_week", rich: "richest_users", givers: "big_givers_week", online: "online_players" };
async function loadTop(tab: TopTab): Promise<TopRow[]> {
  const { data } = await supabase().rpc(RPC[tab], tab === "online" ? { p_limit: 30 } : { p_limit: 10 });
  const rows = (data ?? []) as TopRow[];
  return tab === "online" && !rows.length ? recentlyOnline() : rows;
}
/** Nobody online this minute (owner, 2026-12-10: the list looked broken): players who were in the game in the last
 *  day and are happy to chat, newest first, so there's always someone to message. Blocked either way are left out. */
async function recentlyOnline(): Promise<TopRow[]> {
  const db = supabase();
  const { data: auth } = await db.auth.getUser();
  const me = auth.user?.id;
  if (!me) return [];
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const [{ data: people }, { data: blocks }] = await Promise.all([
    db.from("profiles").select("id, username, look:citizen->look, last_seen").gte("last_seen", since).eq("chat_off", false).neq("id", me)
      .order("last_seen", { ascending: false }).limit(20),
    db.from("user_blocks").select("blocker_id, blocked_id").or(`blocker_id.eq.${me},blocked_id.eq.${me}`),
  ]);
  const blocked = new Set((blocks ?? []).map((b) => (b.blocker_id === me ? b.blocked_id : b.blocker_id) as string));
  return ((people ?? []) as { id: string; username: string; look: AvatarLookProps | null; last_seen: string }[])
    .filter((p) => p.username && !blocked.has(p.id))
    .map((p) => ({ id: p.id, username: p.username, look: p.look, lastSeen: p.last_seen }));
}
const agoText = (iso: string) => {
  const m = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

/** Send a friend request, or accept theirs. Returns the status now. */
export async function addFriend(id: string): Promise<FriendStatus> {
  const { data, error } = await supabase().rpc("add_friend", { p_user: id });
  if (error) return null;
  // The push to them comes from the database (*_social_push.sql).
  return (data as FriendStatus) ?? null;
}

/** " · last week", " · 3 weeks ago", or nothing for this week. */
const whenOf = (period?: string) =>
  !period || period === "this_week" ? "" : period === "last_week" ? " · last week" : period.startsWith("weeks_ago:") ? ` · ${period.slice(10)} weeks ago`
    : period === "month" ? " · this month" : period === "ever" ? " · all time" : "";

/** Why they're on the list, in a few words. */
function reason(r: TopRow, tab: TopTab): string {
  if (tab === "online") {
    if (r.lastSeen) return `Online ${agoText(r.lastSeen)} · message them`;
    const place = r.placeId ? getPlace(r.placeId)?.name : null;
    return place ? `Available to chat · at ${place}` : "Available to chat";
  }
  if (tab === "rich") return `Net worth AED ${shortAed(Number(r.total ?? 0))}`;
  if (tab === "givers") {
    const bits = [r.gifts ? `gifts AED ${shortAed(Number(r.gifts))}` : "", r.drops ? `cash drops AED ${shortAed(Number(r.drops))}` : ""].filter(Boolean);
    return `Gave AED ${shortAed(Number(r.total ?? 0))}${bits.length ? ` (${bits.join(", ")})` : ""}${whenOf(r.period) || (r.period === "this_week" ? " this week" : "")}`;
  }
  if (r.period === "active") return "One of the most active players";
  const bits: string[] = [];
  if (r.hosted) bits.push(`hosted ${r.hosted} part${r.hosted === 1 ? "y" : "ies"}`);
  if (r.guests) bits.push(`${r.guests} guest${r.guests === 1 ? "" : "s"}`);
  if (r.spaces) bits.push(`${r.spaces} Space${r.spaces === 1 ? "" : "s"}`);
  if (r.wins) bits.push(`${r.wins} win${r.wins === 1 ? "" : "s"}`);
  if (r.invited) bits.push(`brought ${r.invited} friend${r.invited === 1 ? "" : "s"}`);
  if (r.gave) bits.push(`gave AED ${shortAed(Number(r.gave))}`);
  const s = bits.join(" · ");
  return (s ? s[0].toUpperCase() + s.slice(1) : "Active this week") + whenOf(r.period);
}

const INTRO: Record<TopTab, string> = {
  week: "Who did the most with other players since Monday. They host the best parties and Spaces.",
  rich: "The richest make it rain. Add them as friends so you never miss a cash drop at their parties and Spaces.",
  givers: "Who gave the most to other players this week: gifts and cash drops at parties. The top 3 wear the Generous badge.",
  online: "Real players in the city right now who are happy to chat. Say hi: tap Message.",
};
const PERIOD: Record<string, Record<string, string>> = {
  week: {
    last_week: "Nobody's on the board yet this week, so here are last week's top users.",
    month: "A quiet week so far: here are the top users of the last 30 days.",
    active: "A quiet week so far: here are the most active players.",
  },
  givers: {
    last_week: "Nobody has given anything yet this week, so here are last week's Big Givers.",
    month: "A quiet week so far: here are the Big Givers of the last 30 days.",
    ever: "Here are the biggest givers of all time. Make it rain this week to top the list.",
  },
};

export function TopUsersList({ start = "week", dark = false, onAdded }: { start?: TopTab; dark?: boolean; onAdded?: () => void }) {
  const { citizen } = useCitizen();
  const router = useRouter();
  const [tab, setTab] = useState<TopTab>(start);
  const [rows, setRows] = useState<TopRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadTop(tab).then((r) => { if (live) setRows(r); });
    // Who's online changes: fresh every 30 seconds while that tab is open.
    const every = tab === "online" ? setInterval(() => void loadTop(tab).then((r) => { if (live) setRows(r); }), 30_000) : null;
    return () => { live = false; if (every) clearInterval(every); };
  }, [tab]);

  // Everyone on the list, you included, in your real place (the chat tab is only others: the server leaves you out).
  const others = rows ?? [];
  // What each player wears from the Store: a frame round their picture, a styled name tag, a title.
  const styles = usePlayerStyles(others.map((r) => r.id));
  const add = async (id: string) => {
    setBusy(id);
    gameAudio.playClickSound();
    const st = await addFriend(id);
    setBusy(null);
    if (st) { setRows((cur) => cur?.map((r) => (r.id === id ? { ...r, friend: st } : r)) ?? cur); onAdded?.(); }
  };
  const message = (id: string) => { gameAudio.playClickSound(); router.push(`/phone?tab=chats&chat=${id}`); };

  const card = dark ? "bg-white/[0.06] border border-white/10" : "bg-slate-50";
  const muted = dark ? "text-white/55" : "text-slate-500";
  const pill = `h-9 px-3 rounded-full text-xs font-black flex items-center gap-1 ${dark ? "bg-white/10 text-white/70" : "bg-slate-200 text-slate-600"}`;
  // Said once, when nobody at all is on it for this week yet.
  const period = others.some((r) => r.period === "this_week") ? undefined : others[0]?.period;
  const note = period ? PERIOD[tab]?.[period] ?? (tab === "week" || tab === "givers" ? "A quiet week so far: here are the top of the last few weeks." : undefined) : undefined;
  return (
    <div className="space-y-3">
      <div className={`grid grid-cols-4 gap-1 rounded-2xl p-1 ${dark ? "bg-white/5" : "bg-slate-100"}`} role="tablist">
        {([["week", "🏆 Top"], ["rich", "💎 Richest"], ["givers", "💸 Givers"], ["online", "💬 Chat"]] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setRows(null); setTab(id); }}
            className={`h-10 rounded-xl text-[13px] font-black ${tab === id ? (id === "online" ? "bg-emerald-500 text-white" : "bg-amber-400 text-slate-950") : muted}`}>{label}</button>
        ))}
      </div>
      <p className={`text-xs ${muted}`}>{tab === "online" && others[0]?.lastSeen ? "Nobody's online this minute. These players were in the city today and are happy to chat: send a message and they'll see it when they're back." : note ?? INTRO[tab]}</p>
      {tab === "online" && <ChatSwitch dark={dark} />}
      {rows === null ? (
        <p className={`text-center py-6 text-sm ${muted}`}>Loading…</p>
      ) : others.length === 0 ? (
        <p className={`text-center py-6 text-sm ${muted}`}>
          {tab === "givers" ? "Nobody has given anything yet this week. Make it rain at a party and you're first."
            : tab === "online" ? "Nobody's available to chat right now. Check back soon, or invite a friend."
            : "Nobody to show yet."}
        </p>
      ) : (
        <ol className="space-y-1.5">
          {others.map((r, i) => (
            <li key={r.id} className={`flex items-center gap-2.5 rounded-2xl p-2.5 ${r.id === citizen?.id ? (dark ? "bg-amber-400/15 border border-amber-300/40" : "bg-amber-50 ring-1 ring-amber-300") : card}`}>
              {tab !== "online" && <span className={`w-5 text-center text-sm font-black ${i < 3 ? "text-amber-500" : muted}`}>{i + 1}</span>}
              <Link href={`/u/${r.username}`} className="relative shrink-0" aria-label={`@${r.username}'s profile`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={rosterThumb(presetFor(r.look ?? { gender: "woman" }))} alt="" className="w-10 h-10 rounded-full object-cover object-top bg-slate-300"
                  style={styles[r.id]?.frame ? { boxShadow: `0 0 0 2.5px ${frameColour(styles[r.id]?.frame)}` } : undefined} />
                {tab === "online" && !r.lastSeen && <span className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-emerald-500 ring-2 ring-white" />}
              </Link>
              <span className="flex-1 min-w-0">
                <Link href={`/u/${r.username}`} className="block font-black truncate hover:underline"><span className={tagStyle(styles[r.id]?.tag) ? "rounded-full px-2 py-0.5" : ""} style={tagStyle(styles[r.id]?.tag) ?? undefined}>@{r.username}</span>{tab === "givers" && i < 3 && r.period === "this_week" && <span className="ml-1.5 align-middle rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-black text-amber-800">💛 Generous</span>}</Link>
                <span className={`block text-xs truncate ${muted}`}>{styles[r.id]?.title ? <b className="text-amber-500">{cosmeticName(styles[r.id]!.title!).name} · </b> : null}{reason(r, tab)}</span>
              </span>
              {r.id === citizen?.id ? <span className="h-9 px-3 rounded-full text-xs font-black flex items-center bg-amber-400 text-slate-950">You</span>
                : r.friend === "friends" ? <span className={pill}><Check className="w-3.5 h-3.5" /> Friends</span>
                : r.friend === "requested" ? <span className={pill}>Requested</span>
                : (
                  <button onClick={() => void add(r.id)} disabled={busy === r.id} aria-label={r.friend === "incoming" ? `Accept @${r.username}` : `Add @${r.username} as a friend`}
                    className="h-9 px-3 rounded-full bg-sky-500 text-white text-xs font-black flex items-center gap-1 disabled:opacity-60">
                    <UserPlus className="w-3.5 h-3.5" />{r.friend === "incoming" ? "Accept" : "Add"}
                  </button>
                )}
              {r.id !== citizen?.id && <button onClick={() => message(r.id)} aria-label={`Message @${r.username}`}
                className="h-9 w-9 shrink-0 rounded-full bg-emerald-500 text-white flex items-center justify-center"><MessageCircle className="w-4 h-4" /></button>}
            </li>
          ))}
        </ol>
      )}
      {tab !== "online" && <Link href="/wiki/top-users" className={`block text-center text-sm font-black ${dark ? "text-amber-300" : "text-amber-700"}`}>How do I get on this list? ›</Link>}
    </div>
  );
}

/** Whether I show up as available to chat (off for new players until they turn it on). */
function ChatSwitch({ dark }: { dark: boolean }) {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { void supabase().rpc("my_available_to_chat").then(({ data }) => setOn(data !== false)); }, []);
  if (on === null) return null;
  const flip = async () => {
    const next = !on;
    setOn(next);
    const { error } = await supabase().rpc("set_available_to_chat", { p_on: next });
    if (error) setOn(!next);
  };
  return (
    <button onClick={() => void flip()} aria-pressed={on} className={`w-full flex items-center gap-3 rounded-2xl px-3 py-2 text-left ${dark ? "bg-white/5" : "bg-slate-50"}`}>
      <span className="flex-1 text-sm font-bold">{on ? "You're available to chat" : "You're not showing as available"}</span>
      <span className={`w-11 h-6 rounded-full p-0.5 transition-colors ${on ? "bg-emerald-500" : "bg-slate-400"}`}><span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${on ? "translate-x-5" : ""}`} /></span>
    </button>
  );
}

// ---------------------------------------------------------------- shown by itself

const SEEN_WEEK = (id: string) => `top-week:${id}`;
const LAST_VISIT = (id: string) => `last-visit:${id}`;
/** Monday's date in Dubai: the week this is. */
function weekKey(now = Date.now()): string {
  const d = new Date(now + 4 * 3_600_000); // Dubai is UTC+4 all year
  const day = (d.getUTCDay() + 6) % 7; // Monday 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

// Whether the welcome is waiting to show (null until it has looked): home keeps its move-in guide back meanwhile,
// so the top users come first.
let pending: boolean | null = null;
const listeners = new Set<() => void>();
const setPending = (v: boolean) => { if (pending !== v) { pending = v; listeners.forEach((l) => l()); } };
const sub = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export function useTopUsersPending(): boolean | null {
  return useSyncExternalStore(sub, () => pending, () => null);
}

export function TopUsersWelcome() {
  const { citizen } = useCitizen();
  const path = usePathname() ?? "";
  const id = citizen?.id;
  const [mode, setMode] = useState<"new" | "week" | "back" | null>(null);
  const here = /^\/(home|explore)\b/.test(path);

  useEffect(() => {
    if (!id) { setPending(false); return; }
    let want: "new" | "week" | "back" | null = null;
    try {
      const last = Number(localStorage.getItem(LAST_VISIT(id)) ?? 0);
      const seenWeek = localStorage.getItem(SEEN_WEEK(id));
      if (!seenWeek && isNewCitizen(citizen)) want = "new";
      else if (last && Date.now() - last >= 7 * 86_400_000) want = "back";
      else if (seenWeek !== weekKey()) want = "week";
      localStorage.setItem(LAST_VISIT(id), String(Date.now()));
    } catch { /* storage blocked: skip it */ }
    const t = setTimeout(() => { setMode(want); setPending(!!want); }, 0);
    return () => clearTimeout(t);
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // First in line on the map or at home (lib/popups), ahead of today's popups.
  const turn = usePopupTurn("top-users", !!mode && here, POPUP.live);
  const [followed, setFollowed] = useState(0);
  const close = () => {
    if (id) { try { localStorage.setItem(SEEN_WEEK(id), weekKey()); } catch { /* storage blocked */ } }
    setMode(null);
    setPending(false);
  };
  if (!mode || !here || !turn) return null;
  const title = mode === "new" ? "Meet Dubai's top users" : mode === "back" ? "Welcome back! Here's who's on top now" : "Top users this week";
  const sub2 = mode === "new"
    ? "Add them as friends and say hi. They know where the best parties are."
    : "The players everyone's talking about. Add them as friends so you don't miss their parties.";
  const bonus = mode === "new" ? "Add 5 as friends and get AED 5,000." : null;
  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[196] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={title}>
        <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" onClick={close} aria-hidden />
        <div className="relative w-full sm:max-w-md max-h-[92dvh] overflow-y-auto bg-white text-slate-900 rounded-t-[28px] sm:rounded-[28px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-3 shadow-2xl">
          <button onClick={close} aria-label="Close" className="absolute right-4 top-4 w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center"><X className="w-4 h-4" /></button>
          <div className="pr-8">
            <p className="text-3xl">🏆</p>
            <h2 className="text-2xl font-black leading-tight">{title}</h2>
            <p className="text-sm text-slate-600">{sub2}</p>
            {bonus && <p className="mt-1 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-black text-amber-800">💰 {bonus}</p>}
          </div>
          <TopUsersList onAdded={() => {
            setFollowed((f) => f + 1);
            // Adding 5 as friends when you join pays once (the database checks).
            void supabase().rpc("claim_follow_reward").then(({ data }) => { if (Number(data) > 0) checkRewardsNow(); });
          }} />
          <button onClick={close} className="w-full h-12 rounded-2xl bg-slate-900 text-white font-black">
            {followed > 0 ? `Done · ${followed} friend request${followed === 1 ? "" : "s"} sent` : "Maybe later"}
          </button>
        </div>
      </div>
    </ModalPortal>
  );
}
