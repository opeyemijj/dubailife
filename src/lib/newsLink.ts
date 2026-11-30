// Where a What's new entry's button goes (src/data/guide/whats-new.json → href): a page, "phone:<app>" for an app on
// the phone, "play:" for the 🎮 Play sheet, or "help:" for Help.
import { openPhone } from "@/components/layout/PhoneOverlay";
import { openPlay } from "@/components/engagement/PlaySheet";
import { openHelp } from "@/lib/help";

export function goNews(href: string | undefined, push: (to: string) => void) {
  if (!href) return;
  if (href === "play:") openPlay();
  else if (href.startsWith("help:")) openHelp(href.slice(5) || undefined);
  else if (href.startsWith("phone:")) openPhone(href.slice(6) as Parameters<typeof openPhone>[0]);
  else push(href);
}
