// The push a player gets when someone sends them a friend request, or accepts theirs. Same wording and tags as the
// phone's contacts and the in-room Add friend, so a repeat shows once on their device (the tag replaces it).
import { getCitizenState } from "@/lib/citizenStore";
import { sendPushNotification } from "@/lib/push/client";

function me() {
  const c = getCitizenState().citizen;
  return c ? { id: c.id, name: c.username ? `@${c.username}` : "A citizen" } : null;
}

export function pushFriendRequest(toUserId: string) {
  const m = me();
  if (!m || m.id === toUserId) return;
  void sendPushNotification(toUserId, { title: "New Friend Request 🤝", body: `${m.name} wants to be friends with you!`, url: "/gram?inbox=requests", tag: `friend-req-${m.id}` });
}

export function pushFriendAccepted(toUserId: string) {
  const m = me();
  if (!m || m.id === toUserId) return;
  void sendPushNotification(toUserId, { title: "Friend Request Accepted 🤝", body: `${m.name} accepted your friend request!`, url: "/phone?tab=contacts", tag: `friend-acc-${m.id}` });
}
