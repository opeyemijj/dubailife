"use client";
import { ProfileLink } from "@/components/social/ProfileLink";

import { onUserEvent } from "@/lib/userChannel";
import { askForPush } from "@/lib/push/engage";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { UserCheck, UserPlus, X } from "lucide-react";
import { useCitizen } from "@/lib/citizenStore";
import { contacts } from "@/lib/messages";
import { gameAudio } from "@/utils/gameAudio";
import { POPUP, usePopupTurn } from "@/lib/popups";
import { acceptRequest as acceptFriend, rejectRequest, REQUESTS_HREF } from "@/lib/gramInbox";

interface FriendAlert {
  id: string;
  senderId: string;
  username: string;
  displayName: string;
  type: "request" | "accepted";
}

export function FriendRequestListener() {
  const { citizen } = useCitizen();
  const me = citizen?.id;
  const myUsername = citizen?.username;
  const router = useRouter();
  const [alerts, setAlerts] = useState<FriendAlert[]>([]);

  useEffect(() => {
    if (!me) return;

    type Row = { user_id: string; friend_id: string; status: string };
    // Someone asked me to be friends.
    const onRequest = async (row: Row) => {
          if (row.status !== "pending") return;

          const who = (await contacts([row.user_id])).get(row.user_id);
          const username = who?.username ?? "someone";
          const displayName = who?.name ?? username;

          try { navigator.vibrate?.([80, 50, 80]); } catch {}
          gameAudio.playConfirmSound();

          const alertItem: FriendAlert = {
            id: `req-${row.user_id}-${Date.now()}`,
            senderId: row.user_id,
            username,
            displayName,
            type: "request",
          };

          setAlerts((list) => [...list.filter((a) => a.senderId !== row.user_id), alertItem]);
          // A helpful moment to ask for notifications (shown after the alert, rate-limited).
          setTimeout(() => askForPush({ icon: "🤝", title: `@${username} wants to be friends`, text: "Turn on notifications so you never miss a friend request, even when the app is closed." }), 4000);
    };
    // Someone accepted my request.
    const onAccepted = async (row: Row) => {
          if (row.status !== "accepted") return;

          const who = (await contacts([row.friend_id])).get(row.friend_id);
          const username = who?.username ?? "someone";
          const displayName = who?.name ?? username;

          try { navigator.vibrate?.([60, 40, 60]); } catch {}
          gameAudio.playConfirmSound();

          const alertItem: FriendAlert = {
            id: `acc-${row.friend_id}-${Date.now()}`,
            senderId: row.friend_id,
            username,
            displayName,
            type: "accepted",
          };

          setAlerts((list) => [...list.filter((a) => a.senderId !== row.friend_id), alertItem]);
    };
    // On my own channel: the database tells me about requests to me and acceptances of mine.
    return onUserEvent<Row>(me, "friendships", (e) => {
      const row = e.new;
      if (!row) return;
      if (e.eventType === "INSERT" && row.friend_id === me) void onRequest(row);
      else if (e.eventType === "UPDATE" && row.user_id === me) void onAccepted(row);
    });
  }, [me, myUsername]);

  // One popup at a time, in order (lib/popups): it shows when it's its turn, and each alert's time on screen (10 s
  // for a request, 8 s for an acceptance) starts then, so one that waited is still seen.
  const popupTurn = usePopupTurn("friend-request", !(!alerts.length), POPUP.live);
  const shownKey = popupTurn ? alerts.map((a) => `${a.id}|${a.type}`).join(",") : "";
  useEffect(() => {
    if (!shownKey) return;
    const timers = shownKey.split(",").map((k) => {
      const [id, type] = k.split("|");
      return setTimeout(() => setAlerts((list) => list.filter((a) => a.id !== id)), type === "request" ? 10000 : 8000);
    });
    return () => timers.forEach(clearTimeout);
  }, [shownKey]);
  if (!alerts.length) return null;
  if (!popupTurn) return null;

  const acceptRequest = async (alert: FriendAlert) => {
    setAlerts((list) => list.filter((a) => a.id !== alert.id));
    gameAudio.playClickSound();
    await acceptFriend(me!, myUsername, alert.senderId);
  };
  const reject = async (alert: FriendAlert) => {
    setAlerts((list) => list.filter((a) => a.id !== alert.id));
    gameAudio.playClickSound();
    await rejectRequest(me!, alert.senderId);
  };

  const dismiss = (id: string) => {
    setAlerts((list) => list.filter((a) => a.id !== id));
  };

  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-[170] space-y-2 w-[min(92vw,380px)] pointer-events-auto">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          className="flex items-center gap-3 bg-gradient-to-r from-violet-600 to-indigo-600 text-white rounded-2xl p-3 shadow-2xl ring-4 ring-indigo-400/30 animate-[bounce_0.6s_ease-out_1]"
        >
          <div className="w-10 h-10 rounded-full bg-white/20 flex items-center justify-center shrink-0">
            {alert.type === "request" ? <UserPlus className="w-5 h-5 text-white" /> : <UserCheck className="w-5 h-5 text-emerald-300" />}
          </div>
          <div
            className="flex-1 min-w-0 cursor-pointer"
            onClick={() => {
              dismiss(alert.id);
              router.push(alert.type === "request" ? REQUESTS_HREF : "/phone?tab=contacts");
            }}
          >
            <div className="text-xs font-black truncate"><ProfileLink username={alert.username} /></div>
            <div className="text-xs text-indigo-100 truncate">
              {alert.type === "request" ? "sent you a friend request" : "accepted your friend request!"}
            </div>
          </div>
          {alert.type === "request" ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => acceptRequest(alert)}
                className="px-2.5 py-1 bg-white text-indigo-700 text-xs font-black rounded-xl shadow active:scale-95 transition"
              >
                Accept
              </button>
              <button
                onClick={() => void reject(alert)}
                className="px-2.5 py-1 bg-white/15 text-white text-xs font-black rounded-xl active:scale-95 transition"
              >
                Reject
              </button>
              {/* Later: it waits on Gram (the bell and the friend requests card). */}
              <button
                onClick={() => dismiss(alert.id)}
                className="p-1 rounded-full text-white/70 hover:text-white hover:bg-white/10"
                aria-label="Later: answer on Gram"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => dismiss(alert.id)}
              className="p-1 rounded-full text-white/70 hover:text-white hover:bg-white/10"
              aria-label="Dismiss"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

