"use client";

// The Gram inbox: friend requests waiting for me (accept or reject) and my Gram notifications (new followers, likes,
// comments, mentions). One count for the badges on Gram (the bell on the Gram page and the Gram button in the bottom
// bar). Requests arrive live on my own channel (lib/userChannel); notifications are checked every minute.

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import { onUserEvent } from "@/lib/userChannel";
import { socialUnread } from "@/lib/social";
import { sendPushNotification } from "@/lib/push/client";

/** Tell every badge to count again (after accepting, rejecting or reading). */
export const INBOX_CHANGED = "dubai:gram-inbox";
export const inboxChanged = () => { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(INBOX_CHANGED)); };

/** Where a friend request takes you: the Gram inbox, opened on requests. */
export const REQUESTS_HREF = "/gram?inbox=requests";

export interface FriendRequest { userId: string; at: string }

/** Friend requests sent to me that I haven't answered yet, newest first. */
export async function pendingRequests(me: string): Promise<FriendRequest[]> {
  const { data } = await supabase().from("friendships").select("user_id, created_at")
    .eq("friend_id", me).eq("status", "pending").order("created_at", { ascending: false }).limit(200);
  return (data ?? []).map((r) => ({ userId: r.user_id as string, at: r.created_at as string }));
}

/** Accept their request: we're friends, and they hear about it. */
export async function acceptRequest(me: string, myUsername: string | undefined, from: string): Promise<boolean> {
  const { error } = await supabase().from("friendships").update({ status: "accepted" }).eq("user_id", from).eq("friend_id", me);
  if (error) return false;
  void sendPushNotification(from, {
    title: "Friend Request Accepted 🤝",
    body: `@${myUsername || "Your friend"} accepted your friend request!`,
    url: "/phone?tab=contacts",
    tag: `friend-acc-${me}`,
  });
  inboxChanged();
  return true;
}

/** Reject their request (quietly: they aren't told). They can ask again later. */
export async function rejectRequest(me: string, from: string): Promise<boolean> {
  const { error } = await supabase().from("friendships").delete().eq("user_id", from).eq("friend_id", me).eq("status", "pending");
  if (error) return false;
  inboxChanged();
  return true;
}

/** How many friend requests are waiting and how many Gram notifications are unread, kept up to date. */
export function useGramInbox(me: string | undefined) {
  const [counts, setCounts] = useState({ requests: 0, unread: 0 });
  useEffect(() => {
    if (!me) return;
    let live = true;
    const check = async () => {
      const [{ count }, unread] = await Promise.all([
        supabase().from("friendships").select("user_id", { count: "exact", head: true }).eq("friend_id", me).eq("status", "pending"),
        socialUnread(),
      ]);
      if (live) setCounts({ requests: count ?? 0, unread: unread.data ?? 0 });
    };
    const first = setTimeout(() => void check(), 1500);
    const every = setInterval(() => void check(), 60_000);
    const again = () => void check();
    window.addEventListener(INBOX_CHANGED, again);
    // A request sent to me (or taken back) shows at once.
    const off = onUserEvent<{ friend_id: string }>(me, "friendships", () => void check());
    return () => { live = false; clearTimeout(first); clearInterval(every); window.removeEventListener(INBOX_CHANGED, again); off(); };
  }, [me]);
  return { ...counts, total: counts.requests + counts.unread };
}
