"use client";

// Web Push client (Taha, 2026-12-11: «اعمل حوار الاشعارات بس وضبطه
// جامد»). Subscriptions live in public.push_subscriptions (RLS own-only);
// sending is server-side (DB triggers -> pg_net -> send-push Edge
// Function). The VAPID *public* key is public by design; the private key
// never leaves Edge Function secrets.

import { getDb, getSessionUser } from "@/lib/backend";

export const VAPID_PUBLIC_KEY =
  "BNHPbaNDaFTe-ZiKbFMhLYYJrkYhT3IM0YH7a_j7vLbm5cXTJqNmal_ZIawcGY31QjrWOhum7vCk6J9aJwtfPEQ";

export const PUSH_STATE_EVENT = "fareshare:push-state";

export type PushState =
  | "loading"
  | "unsupported"
  | "ios-needs-install"
  | "default"
  | "subscribed"
  // A browser subscription exists, but this account could not claim it.
  | "rebind-failed"
  | "unsubscribed"
  | "denied";

const CLAIM_TIMEOUT_MS = 6000;

// releasePushSubscription blocks sign-out for at most roughly 3.3 seconds.
// (Audit-B leftover 2026-12-11: release must CONFIRM, retry, and
// report failure instead of silently leaving the previous account's
// pushes flowing to a signed-out device.)
const RELEASE_LOOKUP_BUDGET_MS = 1200;
const RELEASE_DB_BUDGET_MS = 1500;
const RELEASE_UNSUBSCRIBE_BUDGET_MS = 600;
const RELEASE_ATTEMPTS = 2;
const RELEASE_RETRY_DELAY_MS = 120;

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
  return navigator.serviceWorker.register("/sw.js");
}

function publishPushState(state: PushState): PushState {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent<PushState>(PUSH_STATE_EVENT, { detail: state }),
    );
  }
  return state;
}

function unsupportedPushState(): PushState {
  return isIOSDevice() && !isStandalone()
    ? "ios-needs-install"
    : "unsupported";
}

function noSubscriptionState(): PushState {
  if (Notification.permission === "denied") return "denied";
  return Notification.permission === "granted" ? "unsubscribed" : "default";
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("push_operation_timeout")),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Serialize claim/enable/disable/release: a slow claim RPC must not
// land AFTER a confirmed release and resurrect the outgoing
// account's row on a retained browser endpoint (Kimi adversarial
// review). The chain waits for the raw operation, not the caller's
// timeout wrapper. Generation bumps on disable/release so a claim
// that was queued/started before them refuses to (re)create a row.
let pushOpChain: Promise<unknown> = Promise.resolve();
let pushGeneration = 0;

function enqueuePushOp<T>(op: () => Promise<T>): Promise<T> {
  const run = pushOpChain.then(op, op);
  pushOpChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function hasAuthToken(): boolean {
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        return true;
      }
    }
  } catch {
    // Unreadable storage: treat as token-present (transient), never guest.
    return true;
  }
  return false;
}

// "no-user" is not a rebind failure: a guest with a leftover browser
// subscription has nothing to claim it to (the row was released at
// sign-out), so the UI must not show a failure state for it.
type ClaimResult = boolean | "no-user";

async function saveSubscription(
  sub: PushSubscription,
  generation: number,
): Promise<ClaimResult> {
  const db = getDb();
  const user = await getSessionUser();
  if (!db || !user) {
    // Token present but no live user = transient session failure:
    // report a retryable failure, not "guest, nothing to claim" —
    // the bell would otherwise mark the user rebound and stop.
    return hasAuthToken() ? false : "no-user";
  }
  if (generation !== pushGeneration) return false;

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return false;

  const { data, error } = await db.rpc("claim_push_subscription", {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys.p256dh,
    p_auth: json.keys.auth,
    p_user_agent: navigator.userAgent.slice(0, 300),
  });
  return !error && data === true;
}

async function claimSubscription(sub: PushSubscription): Promise<ClaimResult> {
  const generation = pushGeneration;
  try {
    return await withTimeout(
      enqueuePushOp(() => saveSubscription(sub, generation)),
      CLAIM_TIMEOUT_MS,
    );
  } catch {
    return false;
  }
}

async function deleteSubscriptionRow(endpoint: string): Promise<boolean> {
  try {
    const db = getDb();
    if (!db) return false;
    const { error } = await db
      .from("push_subscriptions")
      .delete()
      .eq("endpoint", endpoint);
    return !error;
  } catch {
    return false;
  }
}

/**
 * DELETE RETURNING proves deletion when a row was removed. The follow-up
 * read covers an already-deleted/already-reassigned endpoint. With own-only
 * RLS, an invisible row is accepted only after confirming that the same
 * authenticated session is still live; an anonymous empty read is not proof.
 */
async function deleteAndVerifyRelease(endpoint: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  const user = await getSessionUser();
  if (!user) return false;

  const { data: deleted, error: deleteError } = await db
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", endpoint)
    .select("user_id");

  if (deleteError) return false;
  if (deleted && deleted.length > 0) return true;

  const { data: remaining, error: verifyError } = await db
    .from("push_subscriptions")
    .select("user_id")
    .eq("endpoint", endpoint)
    .maybeSingle();

  if (verifyError) return false;

  // A still-visible row is safe only if it is no longer ours.
  if (remaining) return remaining.user_id !== user.id;

  const stillSignedIn = await getSessionUser();
  return stillSignedIn?.id === user.id;
}

async function confirmReleaseWithRetry(endpoint: string): Promise<boolean> {
  for (let attempt = 0; attempt < RELEASE_ATTEMPTS; attempt += 1) {
    try {
      if (await deleteAndVerifyRelease(endpoint)) return true;
    } catch {
      // Retry below; false is returned if confirmation never succeeds.
    }

    if (attempt + 1 < RELEASE_ATTEMPTS) {
      await delay(RELEASE_RETRY_DELAY_MS);
    }
  }
  return false;
}

/**
 * Returns true only when this device is confirmed unable to receive the
 * outgoing account's pushes:
 *
 * 1. the endpoint row is confirmed deleted/not ours; or
 * 2. as a privacy fallback, the browser endpoint is successfully revoked.
 *
 * The fallback intentionally trades instant rebind on the next sign-in for
 * privacy. Permission is retained, but the user must enable push again.
 */
export async function releasePushSubscription(): Promise<boolean> {
  if (typeof window === "undefined" || !pushSupported()) return true;
  // Invalidate any claim queued before this release, synchronously.
  pushGeneration += 1;

  let sub: PushSubscription | null;
  try {
    sub = await withTimeout(
      (async () => {
        const reg = await registration();
        return reg.pushManager.getSubscription();
      })(),
      RELEASE_LOOKUP_BUDGET_MS,
    );
  } catch {
    return false;
  }

  // Without a browser endpoint, this device cannot receive the old pushes.
  if (!sub) return true;

  // Serialized behind any in-flight claim so its row (if it lands)
  // is deleted by this release, never after it. If the chain cannot
  // confirm within budget, the unsubscribe fallback below revokes
  // the endpoint, making any late-landing row harmless.
  const confirmed = await withTimeout(
    enqueuePushOp(() => confirmReleaseWithRetry(sub.endpoint)),
    RELEASE_DB_BUDGET_MS,
  ).catch(() => false);

  if (confirmed) {
    // Keep the browser subscription for instant claim by the next account.
    return true;
  }

  try {
    // A revoked endpoint is safe even if the orphan DB row cannot be
    // confirmed deleted. A false/timeout result remains a reported failure.
    return await withTimeout(
      sub.unsubscribe(),
      RELEASE_UNSUBSCRIBE_BUDGET_MS,
    );
  } catch {
    return false;
  }
}

export async function currentPushState(): Promise<PushState> {
  if (typeof window === "undefined") return "loading";
  if (!pushSupported()) return publishPushState(unsupportedPushState());
  if (Notification.permission === "denied") {
    return publishPushState("denied");
  }

  let sub: PushSubscription | null;
  try {
    const reg = await registration();
    sub = await reg.pushManager.getSubscription();
  } catch {
    return publishPushState("unsupported");
  }

  if (sub) {
    // A live browser subscription is not enough: this account must have
    // successfully claimed it before the UI may say "subscribed".
    const claimed = await claimSubscription(sub);
    if (claimed === "no-user") return publishPushState(noSubscriptionState());
    return publishPushState(claimed ? "subscribed" : "rebind-failed");
  }

  return publishPushState(noSubscriptionState());
}

/** Ask permission (must be from a user gesture) + subscribe + save. */
export async function enablePush(): Promise<PushState> {
  if (typeof window === "undefined") return "loading";
  if (!pushSupported()) return publishPushState(unsupportedPushState());

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return publishPushState(permission === "denied" ? "denied" : "default");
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

  const claimed = await claimSubscription(sub);

  // Keep the browser subscription on claim failure so the bell or the
  // tap-to-retry row can claim it later without requesting permission again.
  return publishPushState(claimed === true ? "subscribed" : "rebind-failed");
}

export async function disablePush(): Promise<PushState> {
  if (typeof window === "undefined") return "loading";
  if (!pushSupported()) return publishPushState(unsupportedPushState());
  pushGeneration += 1;
  return enqueuePushOp(disablePushLocked);
}

async function disablePushLocked(): Promise<PushState> {
  const reg = await registration();
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return publishPushState(noSubscriptionState());

  // Revoke first. If this fails, leave the server row untouched and throw:
  // the toggle must not claim that push was disabled while it is still live.
  const unsubscribed = await sub.unsubscribe();
  if (!unsubscribed) throw new Error("push_unsubscribe_failed");

  // The endpoint is now dead, so row-cleanup failure cannot keep delivering
  // pushes to this device. Cleanup is still bounded and its error checked.
  await withTimeout(
    deleteSubscriptionRow(sub.endpoint),
    RELEASE_DB_BUDGET_MS,
  ).catch(() => false);

  return publishPushState(noSubscriptionState());
}
