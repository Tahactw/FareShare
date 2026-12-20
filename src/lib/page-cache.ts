"use client";

/**
 * Best-effort clear of the service worker's page cache (#1430).
 *
 * public/sw.js keeps up to 30 visited-route shells in
 * `fs-sw-v2-pages`, keyed by normalized pathname. The shells carry
 * no account data, but the key set itself is a visited-route
 * history (e.g. /profile/, /driver/…, /admin/verifications/) that
 * survived sign-out — on a shared device the next person inherits
 * it. Cache Storage is origin-scoped, so the page can delete the
 * cache directly; no service worker message is needed.
 *
 * Only the -pages cache is cleared (Dash's decision on #1430):
 * fs-sw-v2-static / fs-sw-v2-media hold hashed assets and icons,
 * and dropping them would cost offline installability. The worker
 * recreates the page cache on the next navigation it handles.
 *
 * Fire-and-forget by contract, like closeDeliveredNotifications:
 * never blocks or fails sign-out / sign-in, and never throws.
 * Every sign-out purge site reaches this via
 * releasePushSubscription; the two sign-in completion purges
 * (#1366) call it directly.
 */
export function clearPageCache(): void {
  if (typeof window === "undefined" || !("caches" in window)) {
    return;
  }
  try {
    void caches.delete("fs-sw-v2-pages").catch(() => {
      // Best-effort: a failed clear must never fail the purge.
    });
  } catch {
    // Synchronous Cache Storage access failure: same best-effort rule.
  }
}
