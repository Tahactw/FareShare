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
import {
  capUserIds,
  dispatchPush,
  pushPolicy,
  SEND_TIMEOUT_MS,
} from "./dispatch.ts";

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
  // Optional, forward-compatible: triggers do not send this yet, so
  // TTL/urgency is inferred from the tag until they do (dispatch.ts).
  type?: string;
};

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") {
    return new Response("method not allowed", { status: 405 });
  }
  if (!WEBHOOK_SECRET || req.headers.get("x-push-secret") !== WEBHOOK_SECRET) {
    return new Response("unauthorized", { status: 401 });
  }

  let rawPayload: unknown;
  try {
    rawPayload = await req.json();
  } catch {
    return new Response("bad json", { status: 400 });
  }
  // Valid JSON is not necessarily a request object: null/array/string
  // payloads used to throw on .user_ids (500) instead of a clean 400.
  if (
    typeof rawPayload !== "object" ||
    rawPayload === null ||
    Array.isArray(rawPayload)
  ) {
    return new Response("bad json", { status: 400 });
  }
  const payload = rawPayload as PushRequest;

  const rawUserIds = Array.isArray(payload.user_ids)
    ? payload.user_ids.filter((id) => typeof id === "string" && id)
    : [];
  // Dedupe + hard cap per request (issue #944): a malformed or
  // oversized trigger payload must not fan out without bound.
  const { ids: userIds, truncated } = capUserIds(rawUserIds);
  if (truncated > 0) {
    console.warn(
      JSON.stringify({ event: "push_recipients_truncated", truncated }),
    );
  }
  if (
    !userIds.length ||
    typeof payload.title !== "string" ||
    !payload.title
  ) {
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

  // Defense in depth (migration 20261217163000 enforces the same list at
  // write time): never POST to a non-push-service host, even if a row
  // predates the allowlist or was written by a privileged path.
  const allowedSubs = subs.filter((sub) => {
    try {
      const host = new URL(sub.endpoint).hostname.toLowerCase();
      return (
        host === "fcm.googleapis.com" ||
        host === "android.googleapis.com" ||
        host === "updates.push.services.mozilla.com" ||
        host === "web.push.apple.com" ||
        host.endsWith(".notify.windows.com")
      );
    } catch {
      return false;
    }
  });
  if (!allowedSubs.length) {
    return Response.json({ sent: 0, skipped: subs.length });
  }

  // Non-string body/url/tag (object/number from a malformed trigger
  // payload) fall back to the same defaults as missing fields, so the
  // service worker never receives e.g. an object title/body.
  const message = JSON.stringify({
    title: payload.title,
    body: typeof payload.body === "string" ? payload.body : "",
    url:
      typeof payload.url === "string" && payload.url
        ? payload.url
        : "/home/",
    tag:
      typeof payload.tag === "string" && payload.tag
        ? payload.tag
        : "fareshare",
  });

  const policy = pushPolicy(
    typeof payload.type === "string" ? payload.type : undefined,
    typeof payload.tag === "string" ? payload.tag : "",
  );
  const startedAt = Date.now();
  const { counters, deadIds } = await dispatchPush(allowedSubs, {
    send: async (sub) => {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        message,
        {
          TTL: policy.ttlSeconds,
          urgency: policy.urgency,
          timeout: SEND_TIMEOUT_MS,
        },
      );
    },
  });

  if (deadIds.length) {
    await supabase.from("push_subscriptions").delete().in("id", deadIds);
  }

  // Structured counters for diagnosis; no endpoints, user ids, or
  // message content ever reach the logs.
  console.log(
    JSON.stringify({
      event: "push_dispatch",
      category: policy.category,
      recipients: userIds.length,
      subscriptions: allowedSubs.length,
      skipped: subs.length - allowedSubs.length,
      sent: counters.sent,
      failed: counters.failed,
      pruned: counters.pruned,
      retried: counters.retried,
      reasons: counters.reasons,
      durationMs: Date.now() - startedAt,
    }),
  );

  return Response.json({
    sent: counters.sent,
    failed: counters.failed,
    pruned: counters.pruned,
    retried: counters.retried,
  });
});
