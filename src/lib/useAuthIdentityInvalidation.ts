"use client";

// Shared cross-tab auth-change invalidation (audit-B leftover,
// 2026-12-11). Pages resolve identity mount-only, so signing out or
// switching accounts in ANOTHER tab left the previous account's
// private data + stale currentUserId rendered (and actionable) on
// lobby / mine / summary / meetup / profile / vehicles indefinitely.
// useUserRole already fixes the shell store; this hook is the same
// idea for page-private state: subscribers synchronously CLEAR their
// private state, then re-run their existing loader, which re-resolves
// identity from the live session.
//
// Design (Kimi K3.1, audited): resolved user id is the invalidation
// key — not role (rider→rider switch changes no role). Storage /
// auth / focus / visibility / online events only REQUEST a check;
// commitIdentity() is the only notifier, so an event storm (hint +
// token + SIGNED_IN) fires subscribers once per real transition.
// Token-present + getSession() null = transient refresh failure, NOT
// a sign-out (useUserRole rule): baseline and page data are kept and
// the check retries. Baseline is seeded from the fareshare_user_id
// hint so a switch landing while the first live check is in flight
// cannot be silently absorbed as the baseline.

import { useEffect, useRef } from "react";
import { loadBackend } from "@/lib/backend-lazy";
import { errorCode } from "@/lib/safe-error-log";

type Backend = Awaited<ReturnType<typeof loadBackend>>;
type Subscriber = () => void;

const subscribers = new Set<Subscriber>();

let backend: Backend | null = null;
let started = false;
let authListenerAttached = false;

/**
 * undefined = no baseline yet.
 * null      = confirmed guest baseline.
 * string    = last confirmed (or hint-seeded) session user.
 */
let baselineUserId: string | null | undefined;

let checking = false;
let checkQueued = false;
let checkTimer: number | null = null;
let retryTimer: number | null = null;

const EVENT_DEBOUNCE_MS = 60;
const TRANSIENT_RETRY_MS = 1500;
const TRANSIENT_RETRY_MAX_MS = 30_000;
let transientRetryDelay = TRANSIENT_RETRY_MS;

function readAuthToken(): { readable: boolean; present: boolean } {
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith("sb-") && key.endsWith("-auth-token")) {
        return { readable: true, present: true };
      }
    }
    return { readable: true, present: false };
  } catch {
    // Storage being unavailable must not be interpreted as "token absent".
    return { readable: false, present: false };
  }
}

function scheduleTransientRetry() {
  if (!started || retryTimer !== null) return;
  // Capped exponential backoff: a persistently malformed token must
  // not spin getSession() every 1.5s in a visible tab forever. Any
  // auth/storage/focus event rearms immediately via requestCheck.
  const delay = transientRetryDelay;
  transientRetryDelay = Math.min(transientRetryDelay * 2, TRANSIENT_RETRY_MAX_MS);
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    // A hidden tab gets another chance on visibility/focus; do not
    // keep polling getSession() in the background forever.
    if (document.visibilityState === "visible") void runCheck();
  }, delay);
}

function requestCheck(delay = EVENT_DEBOUNCE_MS) {
  if (!started) return;
  transientRetryDelay = TRANSIENT_RETRY_MS;
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (checkTimer !== null) {
    if (delay > 0) return; // Already coalescing this event storm.
    window.clearTimeout(checkTimer);
    checkTimer = null;
  }
  checkTimer = window.setTimeout(() => {
    checkTimer = null;
    void runCheck();
  }, delay);
}

/**
 * The ONLY function that notifies pages. Mount/baseline establishment
 * is silent; every later confirmed transition (user→null, null→user,
 * A→B) invalidates exactly once.
 */
function commitIdentity(nextUserId: string | null) {
  if (baselineUserId === undefined) {
    baselineUserId = nextUserId;
    return;
  }
  if (baselineUserId === nextUserId) return;
  // Update before notifying: a callback causing another auth/storage
  // event must not invalidate the same transition a second time.
  baselineUserId = nextUserId;
  for (const subscriber of Array.from(subscribers)) {
    try {
      subscriber();
    } catch (error) {
      // One broken page must not prevent other mounted subscribers
      // from clearing their private state.
      console.error("auth_identity_subscriber_failed", errorCode(error));
    }
  }
}

function attachAuthListener(api: Backend) {
  if (authListenerAttached) return;
  const db = api.getDb();
  if (!db) return; // Preview mode.
  authListenerAttached = true;
  db.auth.onAuthStateChange(() => {
    // Deliberately do not invalidate directly from SIGNED_OUT /
    // SIGNED_IN: resolve the live id and let commitIdentity decide.
    // TOKEN_REFRESHED / USER_UPDATED resolve to the same id = no-op.
    requestCheck();
  });
}

async function runCheck(): Promise<void> {
  if (checking) {
    // Do not drop an event that arrived while an earlier getSession()
    // was awaiting a token refresh.
    checkQueued = true;
    return;
  }
  checking = true;
  try {
    let api: Backend;
    try {
      api = backend ?? (await loadBackend());
      backend = api;
    } catch {
      scheduleTransientRetry();
      return;
    }
    if (!api.getDb()) {
      if (!api.isBackendConfigured()) {
        // Preview mode: no auth listener, no guest inference, no callback.
        return;
      }
      // Configured but initialization failed (backend.ts getDb() is also
      // null then): not preview. A cross-tab sign-out must still clear
      // this tab's private page state — no auth token in storage is a
      // confirmed guest, the same rule as the live check below. Token
      // present (or storage unreadable) is transient: keep baseline and
      // page data, retry with the capped backoff.
      const token = readAuthToken();
      if (token.readable && !token.present) {
        commitIdentity(null);
        return;
      }
      scheduleTransientRetry();
      return;
    }
    attachAuthListener(api);

    let liveUserId: string | null = null;
    try {
      liveUserId = await api.getLiveSessionUserId();
    } catch {
      liveUserId = null;
    }

    // Read storage AFTER the await: the token may have been removed
    // or replaced while getSession() was in flight.
    const token = readAuthToken();

    if (liveUserId) {
      commitIdentity(liveUserId);
      return;
    }
    if (token.readable && !token.present) {
      // No live user and no Supabase token: confirmed guest. A stale
      // fareshare_user_id hint does not override this.
      commitIdentity(null);
      return;
    }
    // Token present + null live id: transient, preserve everything.
    scheduleTransientRetry();
  } finally {
    checking = false;
    if (checkQueued) {
      checkQueued = false;
      requestCheck(0);
    }
  }
}

function startGlobalListeners() {
  if (started) return;
  started = true;

  // Seed the baseline from the hint (written at sign-in and by
  // useUserRole's load). If the hint is stale, the first live check
  // fires one invalidation and the page reloads as the true identity
  // — the safe direction.
  try {
    const hint = window.localStorage.getItem("fareshare_user_id");
    if (hint) baselineUserId = hint;
  } catch {
    // Storage unavailable; first live check establishes the baseline.
  }

  const recheckNow = () => requestCheck(0);
  window.addEventListener("focus", recheckNow);
  window.addEventListener("online", recheckNow);
  window.addEventListener("pageshow", recheckNow);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") recheckNow();
  });
  window.addEventListener("storage", (event) => {
    if (
      event.key === null || // localStorage.clear()
      event.key === "fareshare_user_id" ||
      (event.key &&
        event.key.startsWith("sb-") &&
        event.key.endsWith("-auth-token"))
    ) {
      requestCheck();
    }
  });

  void runCheck();
}

/**
 * onChange must synchronously clear private state, then start the
 * page's existing loader. The loader must resolve identity again; it
 * must not reuse a currentUserId captured from the previous render.
 * The callback is held in a ref, so an inline function does not
 * resubscribe or reset the identity baseline.
 */
export function useAuthIdentityInvalidation(onChange: () => void): void {
  const callbackRef = useRef(onChange);
  useEffect(() => {
    callbackRef.current = onChange;
  });

  useEffect(() => {
    const subscriber = () => callbackRef.current();
    subscribers.add(subscriber);
    startGlobalListeners();
    return () => {
      subscribers.delete(subscriber);
    };
  }, []);
}
