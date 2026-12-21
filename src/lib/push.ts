"use client";

// Web Push client (Taha, 2026-12-11: «اعمل حوار الاشعارات بس وضبطه
// جامد»). Subscriptions live in public.push_subscriptions (RLS own-only);
// sending is server-side (DB triggers -> pg_net -> send-push Edge
// Function). The VAPID *public* key is public by design; the private key
// never leaves Edge Function secrets.

import { getDb, getSessionUser } from "@/lib/backend";
import { clearPageCache } from "@/lib/page-cache";
import { capCodePoints } from "@/lib/invisible-controls";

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
// Browser-side push lookups/subscribe/unsubscribe can hang indefinitely
// (stalled SW registration, push service unreachable). Release already
// budgets its lookup; current/enable/disable must too, or the bell's
// rebind loop and the menu toggle stay busy/loading forever with no
// retry. Permission prompting is deliberately NOT timed out: the user
// may take as long as they need to answer it.
const PUSH_BROWSER_TIMEOUT_MS = 10000;
const PUSH_RELEASE_TOMBSTONE_KEY = "fareshare_push_released";
const PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS = 10000;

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

// A subscription created under a previous VAPID pair can never
// receive sends signed with the current key (401/403, swallowed
// server-side) while the UI kept saying «subscribed». Compare the
// bound applicationServerKey so rotation self-heals on next enable.
function subscriptionKeyMatches(sub: PushSubscription): boolean {
  const bound = sub.options?.applicationServerKey;
  if (!bound) return true;
  const expected = urlBase64ToUint8Array(VAPID_PUBLIC_KEY);
  const actual = new Uint8Array(bound);
  if (actual.length !== expected.length) return false;
  return actual.every((byte, i) => byte === expected[i]);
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

type PushLockManager = {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
};

function getPushLockManager(): PushLockManager | undefined {
  if (typeof navigator === "undefined") return undefined;
  try {
    const locks = (navigator as unknown as { locks?: PushLockManager }).locks;
    return locks && typeof locks.request === "function" ? locks : undefined;
  } catch {
    return undefined;
  }
}

const pushLockAvailable = (): boolean =>
  getPushLockManager() !== undefined;

// enqueuePushOp serializes this tab; Web Locks also serialize other tabs.
function withPushLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = getPushLockManager();
  return locks ? locks.request("fareshare-push", fn) : fn();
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

// The tombstone is only a 10-second anti-auto-reclaim marker, so it
// stores a SHA-256 hash of endpoint+userId, never the raw values:
// if nobody ever reads it again (next person on a shared device
// never enables push, or has no subscription to claim), nothing
// identifying the previous account is left in localStorage.
async function pushReleaseTombstoneHash(
  endpoint: string,
  userId: string | null,
): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(`${endpoint}\0${userId ?? ""}`),
    );
    return Array.from(new Uint8Array(digest), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  } catch {
    return null;
  }
}

async function writePushReleaseTombstone(
  endpoint: string,
  userId: string | null,
  at: number = Date.now(),
): Promise<void> {
  try {
    const hash = await pushReleaseTombstoneHash(endpoint, userId);
    // No hash (no WebCrypto) means no tombstone: never fall back to
    // storing the raw endpoint/userId.
    if (!hash) return;
    window.localStorage.setItem(
      PUSH_RELEASE_TOMBSTONE_KEY,
      JSON.stringify({ hash, at }),
    );
  } catch {
    // The tombstone is best-effort; storage failure must not block release.
  }
}

function clearPushReleaseTombstone(): void {
  try {
    window.localStorage.removeItem(PUSH_RELEASE_TOMBSTONE_KEY);
  } catch {
    // An explicit claim may proceed even when storage is unavailable.
  }
}

type PushReleaseTombstone = {
  hash?: unknown;
  // Legacy shape written before hashing: raw endpoint + userId.
  endpoint?: unknown;
  userId?: unknown;
  at?: unknown;
};

function readPushReleaseTombstone(): PushReleaseTombstone | null {
  const raw = window.localStorage.getItem(PUSH_RELEASE_TOMBSTONE_KEY);
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) {
    clearPushReleaseTombstone();
    return null;
  }
  return parsed as PushReleaseTombstone;
}

// Expired (or implausibly future-dated) markers can never block a
// claim again, so they are deleted instead of lingering. A small
// negative age is clock jitter: keep it, it simply does not block
// until its window starts.
function tombstoneAgeState(at: unknown): "fresh" | "dead" | "malformed" {
  if (typeof at !== "number" || !Number.isFinite(at)) return "malformed";
  const age = Date.now() - at;
  if (
    age >= PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS ||
    age < -PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS
  ) {
    return "dead";
  }
  return "fresh";
}

// Delete an expired/malformed tombstone even when no claim read
// will happen (no browser subscription, guest, unsupported push).
function prunePushReleaseTombstone(): void {
  try {
    const tombstone = readPushReleaseTombstone();
    if (!tombstone) return;
    if (tombstoneAgeState(tombstone.at) !== "fresh") {
      clearPushReleaseTombstone();
    }
  } catch {
    // Malformed JSON (or unreadable storage): drop the key rather
    // than leaving a raw legacy value behind; clear is best-effort.
    clearPushReleaseTombstone();
  }
}

async function pushReleaseTombstoneBlocksClaim(
  endpoint: string,
  userId: string,
): Promise<boolean> {
  try {
    const tombstone = readPushReleaseTombstone();
    if (!tombstone) return false;

    const ageState = tombstoneAgeState(tombstone.at);
    if (ageState !== "fresh") {
      // Expired or malformed: delete it so the previous account's
      // marker does not stay readable indefinitely.
      clearPushReleaseTombstone();
      return false;
    }
    const at = tombstone.at as number;
    const age = Date.now() - at;

    if (typeof tombstone.hash === "string") {
      const hash = await pushReleaseTombstoneHash(endpoint, userId);
      if (!hash || hash !== tombstone.hash) {
        // Foreign marker: it holds only a hash, and deleting it
        // would drop the original account's remaining block window.
        // It is pruned once expired (above / prune on state read).
        return false;
      }
      return age >= 0 && age < PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS;
    }

    if (
      typeof tombstone.endpoint === "string" &&
      (typeof tombstone.userId === "string" || tombstone.userId === null)
    ) {
      // Legacy raw value: evaluate it for this read, then rewrite
      // it hashed (same timestamp) so the raw endpoint/userId are
      // purged on first read without shortening the block window.
      const matches =
        tombstone.endpoint === endpoint && tombstone.userId === userId;
      await writePushReleaseTombstone(
        tombstone.endpoint,
        tombstone.userId,
        at,
      );
      return matches && age >= 0 && age < PUSH_RELEASE_TOMBSTONE_MAX_AGE_MS;
    }

    clearPushReleaseTombstone();
    return false;
  } catch {
    // Missing, malformed, or unreadable tombstones never block a claim.
    clearPushReleaseTombstone();
    return false;
  }
}

// "no-user" is not a rebind failure: a guest with a leftover browser
// subscription has nothing to claim it to (the row was released at
// sign-out), so the UI must not show a failure state for it.
type ClaimResult = boolean | "no-user";

async function saveSubscription(
  sub: PushSubscription,
  generation: number,
  explicit: boolean,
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
  const endpoint = json.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) return false;

  return withPushLock(async () => {
    if (generation !== pushGeneration) return false;

    if (explicit) {
      clearPushReleaseTombstone();
    } else if (await pushReleaseTombstoneBlocksClaim(endpoint, user.id)) {
      return false;
    }

    const { data, error } = await db.rpc("claim_push_subscription", {
      p_endpoint: endpoint,
      p_p256dh: p256dh,
      p_auth: auth,
      p_user_agent: capCodePoints(navigator.userAgent, 300),
    });
    return !error && data === true;
  });
}

async function claimSubscription(
  sub: PushSubscription,
  generation: number,
  explicit: boolean,
): Promise<ClaimResult> {
  if (generation !== pushGeneration) return false;
  try {
    return await withTimeout(
      enqueuePushOp(() => saveSubscription(sub, generation, explicit)),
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
 * Best-effort close of already-delivered push notifications (#1394).
 *
 * releasePushSubscription stops FUTURE pushes, but notifications the
 * service worker already showed (public/sw.js showNotification) stay
 * in the tray / on the lock screen with the previous account's name,
 * destination and trip URL until tapped — on a shared device the
 * next person inherits them. Every sign-out purge site reaches this
 * via releasePushSubscription; the two sign-in completion purges
 * (#1366) call it directly.
 *
 * Fire-and-forget by contract: never blocks or fails sign-out /
 * sign-in, and never throws. Deliberately NOT gated on
 * pushSupported(): a delivered notification can outlive the
 * PushManager/Notification surface that created it, and closing it
 * only needs the service worker registration. getRegistration (not
 * register) so a device that never enabled push does not gain a
 * service worker just to close nothing.
 */
export function closeDeliveredNotifications(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  try {
    void navigator.serviceWorker
      .getRegistration("/")
      .then(async (reg) => {
        if (!reg) return;
        const delivered = await reg.getNotifications();
        for (const notification of delivered) notification.close();
      })
      .catch(() => {
        // Best-effort: a failed close must never fail the purge.
      });
  } catch {
    // Synchronous serviceWorker access failure: same best-effort rule.
  }
}

/**
 * Returns true only when this device is confirmed unable to receive the
 * outgoing account's pushes:
 *
 * 1. with Web Locks, the endpoint row is confirmed deleted/not ours; or
 * 2. as a privacy fallback, and always without Web Locks, the browser
 * endpoint is successfully revoked.
 *
 * The fallback intentionally trades instant rebind on the next sign-in for
 * privacy. Permission is retained, but the user must enable push again.
 */
export async function releasePushSubscription(): Promise<boolean> {
  // #1394: start closing delivered notifications first, before the
  // pushSupported early return (they can exist without it) and
  // before the awaited release below, so the close has the whole
  // release + sign-out to land before profile's hard navigation.
  // #1430: same for the SW page cache (visited-route history);
  // it exists whether or not push was ever enabled.
  closeDeliveredNotifications();
  clearPageCache();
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

  const endpoint = sub.endpoint;
  const locksAvailable = pushLockAvailable();

  // Serialized behind any in-flight claim so its row (if it lands)
  // is deleted by this release, never after it. If the chain cannot
  // confirm within budget, the unsubscribe fallback below revokes
  // the endpoint, making any late-landing row harmless.
  const confirmed = await withTimeout(
    enqueuePushOp(() =>
      withPushLock(async () => {
        let userId: string | null = null;
        try {
          userId = (await getSessionUser())?.id ?? null;
        } catch {
          // A missing tombstone user id must not block the release itself.
        }
        await writePushReleaseTombstone(endpoint, userId);
        return confirmReleaseWithRetry(endpoint);
      }),
    ),
    RELEASE_DB_BUDGET_MS,
  ).catch(() => false);

  if (confirmed && locksAvailable) {
    // Keep the browser subscription for instant claim by the next account.
    return true;
  }

  try {
    // A revoked endpoint is safe even if the orphan DB row cannot be
    // confirmed deleted. Without Web Locks, revocation is required even
    // after a confirmed delete because another tab cannot be serialized.
    // A false/timeout result remains a reported failure.
    return await withTimeout(
      sub.unsubscribe(),
      RELEASE_UNSUBSCRIBE_BUDGET_MS,
    );
  } catch {
    return false;
  }
}

export async function currentPushState(): Promise<PushState> {
  const generation = pushGeneration;
  if (typeof window === "undefined") return "loading";
  // An expired release tombstone must not linger just because this
  // device has no subscription left to claim (issue #1361).
  prunePushReleaseTombstone();
  if (!pushSupported()) return publishPushState(unsupportedPushState());
  if (Notification.permission === "denied") {
    return publishPushState("denied");
  }

  let sub: PushSubscription | null;
  try {
    sub = await withTimeout(
      (async () => {
        const reg = await registration();
        return reg.pushManager.getSubscription();
      })(),
      PUSH_BROWSER_TIMEOUT_MS,
    );
  } catch {
    return publishPushState("unsupported");
  }

  if (sub && !subscriptionKeyMatches(sub)) {
    // Stale-key subscription: not claimable as subscribed. Surface
    // the enable state so the toggle offers a fresh subscribe.
    return publishPushState(noSubscriptionState());
  }
  if (sub) {
    if (generation !== pushGeneration) return noSubscriptionState();

    // A live browser subscription is not enough: this account must have
    // successfully claimed it before the UI may say "subscribed".
    const claimed = await claimSubscription(sub, generation, false);
    if (generation !== pushGeneration) return noSubscriptionState();
    if (claimed === "no-user") return publishPushState(noSubscriptionState());
    return publishPushState(claimed ? "subscribed" : "rebind-failed");
  }

  return publishPushState(noSubscriptionState());
}

/** Ask permission (must be from a user gesture) + subscribe + save. */
export async function enablePush(): Promise<PushState> {
  const generation = pushGeneration;
  if (typeof window === "undefined") return "loading";
  if (!pushSupported()) return publishPushState(unsupportedPushState());

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return publishPushState(permission === "denied" ? "denied" : "default");
  }

  // A timeout throws to the toggle caller, which recovers via
  // currentPushState(); a subscribe that lands late is then found and
  // claimed there instead of leaving the toggle busy forever.
  const reg = await withTimeout(registration(), PUSH_BROWSER_TIMEOUT_MS);
  await withTimeout(navigator.serviceWorker.ready, PUSH_BROWSER_TIMEOUT_MS);

  let sub = await withTimeout(
    reg.pushManager.getSubscription(),
    PUSH_BROWSER_TIMEOUT_MS,
  );
  let createdSubscription = false;
  if (sub && !subscriptionKeyMatches(sub)) {
    await withTimeout(sub.unsubscribe(), PUSH_BROWSER_TIMEOUT_MS).catch(
      () => false,
    );
    sub = null;
  }
  if (!sub) {
    sub = await withTimeout(
      reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(
          VAPID_PUBLIC_KEY,
        ) as BufferSource,
      }),
      PUSH_BROWSER_TIMEOUT_MS,
    );
    createdSubscription = true;
  }

  const browserSubscription = sub;
  const cleanupStaleSubscription = async (): Promise<void> => {
    if (!createdSubscription) return;
    try {
      await browserSubscription.unsubscribe();
    } catch {
      // Best effort: a stale enable must still return without claiming.
    }
  };

  if (generation !== pushGeneration) {
    await cleanupStaleSubscription();
    return noSubscriptionState();
  }

  const claimed = await claimSubscription(
    browserSubscription,
    generation,
    true,
  );
  if (generation !== pushGeneration) {
    await cleanupStaleSubscription();
    return noSubscriptionState();
  }
  if (claimed === "no-user") return publishPushState(noSubscriptionState());

  // On an ordinary claim failure, keep the browser subscription so the bell
  // or the tap-to-retry row can claim it later without requesting permission.
  return publishPushState(claimed === true ? "subscribed" : "rebind-failed");
}

export async function disablePush(): Promise<PushState> {
  if (typeof window === "undefined") return "loading";
  if (!pushSupported()) return publishPushState(unsupportedPushState());
  pushGeneration += 1;
  return enqueuePushOp(() => withPushLock(disablePushLocked));
}

async function disablePushLocked(): Promise<PushState> {
  const sub = await withTimeout(
    (async () => {
      const reg = await registration();
      return reg.pushManager.getSubscription();
    })(),
    PUSH_BROWSER_TIMEOUT_MS,
  );
  if (!sub) return publishPushState(noSubscriptionState());

  // Revoke first. If this fails, leave the server row untouched and throw:
  // the toggle must not claim that push was disabled while it is still live.
  // A timeout also throws; the caller re-reads state, so an unsubscribe
  // that lands late is reflected instead of wedging the op chain.
  const unsubscribed = await withTimeout(
    sub.unsubscribe(),
    PUSH_BROWSER_TIMEOUT_MS,
  );
  if (!unsubscribed) throw new Error("push_unsubscribe_failed");

  // The endpoint is now dead, so row-cleanup failure cannot keep delivering
  // pushes to this device. Cleanup is still bounded and its error checked.
  await withTimeout(
    deleteSubscriptionRow(sub.endpoint),
    RELEASE_DB_BUDGET_MS,
  ).catch(() => false);

  return publishPushState(noSubscriptionState());
}
