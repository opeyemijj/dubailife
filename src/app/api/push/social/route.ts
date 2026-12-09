import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sendPushToSubscription } from "@/lib/push/server";

// Called by the database when a friend request, an accepted request or a follow is waiting to be sent
// (*_social_push.sql), with a secret from Vault. The database hands each one over once.
export async function POST(req: Request) {
  const secret = req.headers.get("x-push-secret");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!secret || !url || !key) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("social_push_take", { p_secret: secret });
  if (error || !data) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const items = data as Array<{ endpoint: string; p256dh: string; auth: string; title: string; body: string; url: string; tag: string | null }>;

  let sent = 0, failed = 0;
  const gone: string[] = [];
  await Promise.all(items.map(async (t) => {
    const r = await sendPushToSubscription({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } },
      { title: t.title, body: t.body, url: t.url, tag: t.tag ?? undefined });
    if (r.ok) sent++; else { failed++; if (r.gone) gone.push(t.endpoint); }
  }));
  if (gone.length) await db.rpc("social_push_done", { p_secret: secret, p_gone: gone });
  return NextResponse.json({ ok: true, sent, failed });
}
