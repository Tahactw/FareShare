"use client";

// Web Push client (Taha, 2026-12-11: «اعمل حوار الاشعارات بس وضبطه
// جامد»). Subscriptions live in public.push_subscriptions (RLS own-only);
// sending is server-side (DB triggers -> pg_net -> send-push Edge
// Function). The VAPID *public* key is public by design; the private key
// never leaves Edge Function secrets.

import { getDb, getSessionUser } from "@/lib/backend";

export const VAPID_PUBLIC_KEY =
  "BNHPbaNDaFTe-ZiKbFMhLYYJrkYhT3IM0YH7a_j7vLbm5cXTJqNmal_ZIawcGY31QjrWOhum7vCk6J9aJwtfPEQ";

export type PushState =
  | "loading"
  | "unsupported" // no SW / PushManager / Notification at all
  | "ios-needs-install" // iPhone Safari tab: push needs installed PWA 16.4+
  | "default" // can ask permission
  | "subscribed"
  | "unsubscribed" // permission granted (or not asked) but no subscription
  | "denied";

function urlBase64ToUint8Array(base64: string): Uint8Array {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function isIOSDevice(): boolean {
  const ua = navigator.userAgent;
  return (
    /iPhone|iPad|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
  );
}

export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function pushSupported(): boolean {
  return (
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

async function registration(): Promise<ServiceWorkerRegistration> {
  // InstallApp registers /sw.js on layout mount; register again here so
  // push never depends on that ordering (same script, no-op if active).
  return navigator.serviceWorker.register("/sw.js");
}

async function saveSubscription(sub: PushSubscription): Promise<boolean> {
  const db = getDb();
  const user = await getSessionUser();
  if (!db || !user) return false;
  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false;
  const { error } = await db.from("push_subscriptions").upsert(
    {
      user_id: user.id,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      user_agent: navigator.userAgent.slice(0, 300),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );
  return !error;
}

async function deleteSubscription(endpoint: string): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
}

export async function currentPushState(): Promise<PushState> {
  if (typeof window === "undefined") return "loading";
  if (!pushSupported()) {
    return isIOSDevice() && !isStandalone()
      ? "ios-needs-install"
      : "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  try {
    const reg = await registration();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      // Keep the server copy fresh (endpoint rotation, new account on
      // the same browser) whenever we observe a live subscription.
      void saveSubscription(sub);
      return "subscribed";
    }
  } catch {
    return "unsupported";
  }
  return Notification.permission === "granted" ? "unsubscribed" : "default";
}

/** Ask permission (must be from a user gesture) + subscribe + save. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) {
    return isIOSDevice() && !isStandalone()
      ? "ios-needs-install"
      : "unsupported";
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return permission === "denied" ? "denied" : "default";
  }
  const reg = await registration();
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(
        VAPID_PUBLIC_KEY,
      ) as BufferSource,
    });
  }
  const saved = await saveSubscription(sub);
  return saved ? "subscribed" : "unsubscribed";
}

export async function disablePush(): Promise<PushState> {
  try {
    const reg = await registration();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await deleteSubscription(sub.endpoint);
      await sub.unsubscribe();
    }
  } catch {
    // Already gone — the desired end state.
  }
  return "unsubscribed";
}
