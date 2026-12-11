// send-push — FareShare Web Push dispatcher (Supabase Edge Function).
//
// Called ONLY by DB triggers via pg_net (see
// migrations/20261211101500_web_push.sql). Authenticated by the shared
// x-push-secret header (Edge secret PUSH_WEBHOOK_SECRET, mirrored in
// Supabase Vault for the triggers). VAPID private key lives only in
// Edge secrets (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT).
// Dead subscriptions (404/410 from the push service) are deleted.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") ?? "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
const VAPID_SUBJECT =
  Deno.env.get("VAPID_SUBJECT") ?? "mailto:taha222869@hu.edu.eg";
const WEBHOOK_SECRET = Deno.env.get("PUSH_WEBHOOK_SECRET") ?? "";

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);

type PushRequest = {
  user_ids?: string[];
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
};

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("method not allowed", { status: 405 });
  }
  if (!WEBHOOK_SECRET || req.headers.get("x-push-secret") !== WEBHOOK_SECRET) {
    return new Response("unauthorized", { status: 401 });
  }

  let payload: PushRequest;
  try {
    payload = await req.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }

  const userIds = Array.isArray(payload.user_ids)
    ? payload.user_ids.filter((id) => typeof id === "string" && id)
    : [];
  if (!userIds.length || !payload.title) {
    return Response.json({ sent: 0, skipped: true });
  }

  const { data: subs, error } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .in("user_id", userIds);
  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
  if (!subs?.length) return Response.json({ sent: 0 });

  const message = JSON.stringify({
    title: payload.title,
    body: payload.body ?? "",
    url: payload.url ?? "/home/",
    tag: payload.tag ?? "fareshare",
  });

  let sent = 0;
  const deadIds: string[] = [];
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          message,
          { TTL: 60 * 60 * 6, urgency: "high" },
        );
        sent += 1;
      } catch (err) {
        const status = (err as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) deadIds.push(sub.id);
      }
    }),
  );

  if (deadIds.length) {
    await supabase.from("push_subscriptions").delete().in("id", deadIds);
  }

  return Response.json({ sent, pruned: deadIds.length });
});
