// Opens a feature from the registry (src/lib/features.ts) wherever it lives: a page, an app on the phone, a tab of
// the Life hub, Discover, a sheet, the invite share, or the Play tab.
import { openPhone } from "@/components/layout/PhoneOverlay";
import { openLife } from "@/components/life/LifeHub";
import { openSheet } from "@/components/layout/HudSheets";
import { openDiscover } from "@/lib/discover";
import { inviteFriends } from "@/lib/invite";

export async function goFeature(go: string, push: (to: string) => void, username?: string): Promise<"copied" | void> {
  if (go.startsWith("phone:")) openPhone(go.slice(6) as Parameters<typeof openPhone>[0]);
  else if (go.startsWith("life:")) openLife(go.slice(5) as Parameters<typeof openLife>[0]);
  else if (go.startsWith("discover:")) openDiscover(go.slice(9) as "do" | "places");
  else if (go.startsWith("sheet:")) openSheet(go.slice(6) as Parameters<typeof openSheet>[0]);
  else if (go === "invite:") { if ((await inviteFriends(username)) === "copied") return "copied"; }
  else if (go === "play:") push("/play");
  else push(go);
}
