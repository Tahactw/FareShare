"use client";

import { loadBackend, loadPush } from "@/lib/backend-lazy";

/**
 * Shared device sign-out for the side drawer (#1543). Mirrors the
 * profile page logout purge set exactly: release this device's push
 * subscription while the session is alive, terminate the session via
 * the backend wrapper (global revoke + local-scope fallback, so an
 * offline device still signs out), purge every identity/preview hint
 * plus tracking/scroll/draft storage, then hard-navigate to /auth so
 * every shell component re-resolves as guest. A failed push release
 * is surfaced on /auth instead of swallowed. Backend/push load
 * lazily so Supabase stays out of the shell's initial JS.
 */
export async function signOutThisDevice(): Promise<void> {
  let pushReleaseConfirmed = false;
  try {
    pushReleaseConfirmed = await (await loadPush()).releasePushSubscription();
  } catch {
    pushReleaseConfirmed = false;
  }
  try {
    await (await loadBackend()).getAuth()?.signOut();
  } catch {
    // Network failure: local state still clears below and the next
    // session check shows the truth instead of a fake sign-out.
  }
  try {
    window.localStorage.removeItem("fareshare_user_id");
    window.localStorage.removeItem("fareshare_campus_id");
    window.localStorage.removeItem("fareshare_user_email");
    window.localStorage.removeItem("fareshare_auth_redirect");
    window.localStorage.removeItem("fareshare_preview_trip");
    window.localStorage.removeItem("fareshare_preview_intent");
    window.localStorage.removeItem("fareshare_preview");
    const trackingKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (
        key?.startsWith("fs-tracking-owner-") ||
        key?.startsWith("fs-tracking-stop-")
      ) {
        trackingKeys.push(key);
      }
    }
    for (const key of trackingKeys) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Best-effort hint cleanup: blocked storage must not stop the
    // hard navigation after the session is already terminated.
  }
  try {
    window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
    window.sessionStorage.removeItem("fareshare_commute_draft");
    window.sessionStorage.removeItem("fs-scroll-positions");
  } catch {
    // Best-effort draft cleanup, same discipline as above.
  }
  window.location.assign(
    pushReleaseConfirmed ? "/auth" : "/auth?error=push_release_failed",
  );
}
