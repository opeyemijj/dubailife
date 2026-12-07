import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { sendPushToSubscription } from "@/lib/push/server";
import UPDATES from "@/data/updates.json";

// Push notifications from the back office (/admin/push). The admin's own session asks the database
// (admin_push_start, *_push_broadcasts.sql), which checks they are an admin, logs it and hands over the devices.
export const maxDuration = 300;

const BATCH = 100;

export async function POST(req: Request) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const audience = ["all", "active", "me"].includes(body.audience) ? body.audience : null;
  if (!audience) return NextResponse.json({ error: "Pick who gets it" }, { status: 400 });

  // An update from src/data/updates.json is sent with its own words; anything else is written in the back office.
  const update = typeof body.updateId === "string" ? UPDATES.updates.find((u) => u.id === body.updateId) : undefined;
  if (body.updateId && !update) return NextResponse.json({ error: "Unknown update" }, { status: 400 });
  const title = update ? update.title : String(body.title ?? "");
  const text = update ? update.body : String(body.body ?? "");
  const url = update ? update.url : String(body.url ?? "/home");

  const { data, error } = await supabase.rpc("admin_push_start", {
    p_title: title, p_body: text, p_url: url, p_audience: audience, p_update_id: update?.id ?? null,
  });
  if (error || !data) {
    const m = error?.message ?? "";
    const reason = m.includes("not_admin") || m.includes("not_permitted") ? "Only admins can send notifications"
      : m.includes("already_sent") ? "This update was already sent to players"
      : m.includes("too_soon") ? "A notification went out less than 2 minutes ago. Wait a moment."
      : m.includes("too_long") ? "Title up to 80 characters, message up to 240"
      : m.includes("missing_text") ? "Write a title and a message" : "Could not send";
    return NextResponse.json({ error: reason }, { status: 400 });
  }

  const { id, url: safeUrl, targets } = data as { id: number; url: string; targets: Array<{ endpoint: string; p256dh: string; auth: string }> };
  const tag = update ? `update-${update.id}` : `news-${id}`;
  let sent = 0, failed = 0;
  const gone: string[] = [];
  // In batches, so a big list doesn't open thousands of connections at once.
  for (let i = 0; i < targets.length; i += BATCH) {
    await Promise.all(targets.slice(i, i + BATCH).map(async (t) => {
      const r = await sendPushToSubscription({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
        { title, body: text, url: safeUrl, tag }, 86400);
      if (r.ok) sent++; else { failed++; if (r.gone) gone.push(t.endpoint); }
    }));
  }
  await supabase.rpc("admin_push_done", { p_id: id, p_sent: sent, p_failed: failed, p_gone: gone });
  return NextResponse.json({ ok: true, devices: targets.length, sent, failed, gone: gone.length });
}
