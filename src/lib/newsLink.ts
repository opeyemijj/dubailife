// Where a What's new entry's button goes (src/data/guide/whats-new.json → href): a page, "phone:<app>" for an app on
// the phone, or "play:" for the 🎮 Play sheet.
import { openPhone } from "@/components/layout/PhoneOverlay";
import { openPlay } from "@/components/engagement/PlaySheet";

export function goNews(href: string | undefined, push: (to: string) => void) {
  if (!href) return;
  if (href === "play:") openPlay();
  else if (href.startsWith("phone:")) openPhone(href.slice(6) as Parameters<typeof openPhone>[0]);
  else push(href);
}
