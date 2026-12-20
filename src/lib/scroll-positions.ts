// Scroll-position route keys (SmoothScroll, issue #813).
//
// Positions persist in sessionStorage, so the key must never carry
// query data: /trips/track/?t=<family-share token> is a public page
// (no sign-in, so the sign-out purge never fires for a family
// member), and scrolling or clicking there used to persist the live
// revocable token as a storage key for the whole tab session,
// surviving revocation/expiry. /matches/?intent=<id>,
// /safety/?trip_id=<id> and /auth?redirect=… leaked IDs the same
// way. Same rule as the service-worker page-cache keys: pathname
// only, plus an exact allowlist of fixed UI-state pairs whose values
// are literals the app itself writes (never user-supplied data —
// ?browse=<anything> must not persist). /home (hub) and
// /home?browse=1 (browse list) are genuinely different surfaces and
// keep distinct offsets; every other query state shares its
// pathname's offset.
//
// The pathname itself can carry an ID too: the only dynamic route,
// /trips/<id>/{lobby,meetup,summary} (plus bare /trips/<id>, which
// redirects to the lobby), persisted the tripId as a sessionStorage
// key for the whole tab session. The sign-out purge sites clear it
// in-tab, but a cross-tab account switch never touches this tab's
// sessionStorage or SmoothScroll's in-memory map, so the previous
// account's tripIds survived on a shared device — the same leak the
// service worker's pageCacheKey normalization fixed for Cache
// Storage (#1371). Mirror it here: trip routes key by section
// placeholder, so every trip shares one pop-restore offset per
// section (forward navigation already resets to the top).

const SAFE_QUERY_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["browse", "1"],
  ["mode", "signin"],
  ["mode", "signup"],
  ["mode", "drive"],
  ["type", "data_request"],
];

/**
 * Normalize a pathname for use as a storage key: dynamic trip routes
 * collapse to their section placeholder so no tripId persists. Same
 * shape as pageCacheKey in public/sw.js — keep the two in sync.
 */
function normalizedPathname(pathname: string): string {
  const trip = pathname.match(/^\/trips\/[^/]+\/(lobby|meetup|summary)\/?$/);
  if (trip) return `/trips/_/${trip[1]}/`;
  if (/^\/trips\/(?!mine\/?$|track\/?$)[^/]+\/?$/.test(pathname)) {
    return "/trips/_/lobby/";
  }
  return pathname;
}

/**
 * Canonical scroll-position key for a route: the normalized pathname
 * plus any allowlisted exact query pairs, in allowlist order.
 * `search` may be a query string (with or without "?") or
 * URLSearchParams.
 */
export function scrollRouteKey(
  pathname: string,
  search?: string | URLSearchParams | null,
): string {
  const normalized = normalizedPathname(pathname);
  if (!search) return normalized;
  const params =
    typeof search === "string"
      ? new URLSearchParams(search.replace(/^\?/, ""))
      : search;
  const kept = SAFE_QUERY_PAIRS.filter(
    ([name, value]) => params.get(name) === value,
  ).map(([name, value]) => `${name}=${value}`);
  return kept.length > 0 ? `${normalized}?${kept.join("&")}` : normalized;
}

/**
 * Sanitize a parsed fs-scroll-positions value: keep finite numeric
 * offsets, re-derive every key through scrollRouteKey so legacy
 * query-bearing keys (family token, intent/trip IDs) lose their
 * query and legacy tripId-bearing pathname keys collapse to their
 * section placeholder on first load, and report whether anything
 * was dropped or rewritten so the caller can proactively rewrite
 * storage instead
 * of leaving a legacy token key sitting there until the next
 * scroll. Collisions after sanitizing keep the later entry — the
 * stored order is save order (saveCurrent delete+sets), so later is
 * more recent.
 */
export function sanitizeStoredPositions(parsed: unknown): {
  positions: Map<string, number>;
  changed: boolean;
} {
  const positions = new Map<string, number>();
  if (!parsed || typeof parsed !== "object") {
    return { positions, changed: parsed != null };
  }
  let changed = false;
  for (const [key, value] of Object.entries(
    parsed as Record<string, unknown>,
  )) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      changed = true;
      continue;
    }
    const queryStart = key.indexOf("?");
    const sanitized =
      queryStart === -1
        ? scrollRouteKey(key)
        : scrollRouteKey(key.slice(0, queryStart), key.slice(queryStart + 1));
    if (sanitized !== key) changed = true;
    positions.delete(sanitized);
    positions.set(sanitized, value);
  }
  return { positions, changed };
}
