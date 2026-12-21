// FareShare service worker — exists for PWA installability (Chrome
// requires a fetch handler) and faster repeat loads of hashed assets.
// It must NEVER serve a stale app: navigations are network-first and
// only fall back to cache when the network is gone; only immutable,
// content-hashed /_next/static/ assets are cache-first. Bump VERSION
// if this file's strategy ever changes.
// VERSION intentionally stays fs-sw-v2 for the trim/SWR additions below:
// bumping it would delete the whole static cache on activate, breaking
// already-open pages that still reference old hashed chunks. The new
// caches are additive and the old ones are trimmed instead.
const VERSION = "fs-sw-v2";
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const MEDIA_CACHE = `${VERSION}-media`;
// Caps so hashed chunks / cached shells / icons cannot grow forever on a
// student's phone. FIFO by insertion order (cache.keys() order) — an
// evicted chunk is simply refetched online.
const STATIC_LIMIT = 150;
const PAGE_LIMIT = 30;
const MEDIA_LIMIT = 32;

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  const excess = keys.length - maxEntries;
  if (excess <= 0) return;
  await Promise.all(keys.slice(0, excess).map((key) => cache.delete(key)));
}

async function putAndTrim(cacheName, request, response, maxEntries) {
  if (!response || response.status !== 200 || response.type !== "basic") {
    return;
  }
  // Caching is best-effort and must never break a successful network
  // response: cache.put rejects with QuotaExceededError on a full
  // phone, and every caller awaits this before returning the fetched
  // response — an uncaught rejection failed chunk loads, sent online
  // navigations to the stale/offline fallback, and broke uncached
  // icons/lottie. Swallow (with a warning) and let the caller serve
  // the network response; the next visit simply retries the write.
  try {
    const cache = await caches.open(cacheName);
    await cache.put(request, response);
    await trimCache(cacheName, maxEntries);
  } catch (error) {
    console.warn("sw cache write failed", cacheName, error);
  }
}

// Cache reads are best-effort too, like the writes above: if Cache
// Storage is blocked/corrupted (private mode, storage pressure),
// caches.open/match reject — and an unguarded read before fetch()
// rejects respondWith, failing hashed chunks/icons even though the
// network is fine. A failed read is just a miss: fall through to
// the network.
async function matchCache(cacheName, request) {
  try {
    const cache = await caches.open(cacheName);
    return await cache.match(request);
  } catch (error) {
    console.warn("sw cache read failed", cacheName, error);
    return undefined;
  }
}

// Navigations used to be cached under the full request URL, so a
// family share link (/trips/track/?t=<token>) or /matches/?intent=<id>
// persisted its query — including the revocable token — as a Cache
// Storage key past expiry/revocation. Shells are static export and
// never vary by query (the track page reads the token client-side),
// so navigations are now keyed by pathname only; purge the legacy
// query-bearing keys wherever they already landed.
//
// The pathname alone still leaks on the only dynamic routes,
// /trips/<id>/{lobby,meetup,summary}: the tripId sat in the key name
// itself, surviving sign-out/account switch on a shared device
// (issue #1371). Normalize those to the placeholder shells that are
// already precached below — the shell is identical for every trip —
// at write and match time, and purge legacy ID-bearing keys with
// the query-bearing ones. The bare /trips/<id>[/] form leaks the
// same way: _redirects 302s it to /trips/<id>/lobby/, fetch()
// follows the redirect and succeeds, so the lobby shell would be
// cached under the ID-bearing bare pathname — normalize it to the
// lobby shell too, excluding the static mine/track segments.
function pageCacheKey(pathname) {
  const trip = pathname.match(/^\/trips\/[^/]+\/(lobby|meetup|summary)\/?$/);
  if (trip) return `/trips/_/${trip[1]}/`;
  if (/^\/trips\/(?!mine\/?$|track\/?$)[^/]+\/?$/.test(pathname)) {
    return "/trips/_/lobby/";
  }
  return pathname;
}

async function purgeQueryBearingPageKeys() {
  try {
    const cache = await caches.open(PAGE_CACHE);
    const keys = await cache.keys();
    await Promise.all(
      keys
        .filter((key) => {
          const { pathname, search } = new URL(key.url);
          return search || pathname !== pageCacheKey(pathname);
        })
        .map((key) => cache.delete(key)),
    );
  } catch (error) {
    console.warn("sw page-key purge failed", error);
  }
}

self.addEventListener("install", (event) => {
  // No skipWaiting (issue #947): an updated worker waits until the
  // user taps "حدّث دلوقتي" in the update notice, which posts
  // SKIP_WAITING below. First install still activates immediately
  // (no existing controller), and navigations stay network-first,
  // so a waiting worker never serves a stale app.
  // Precache the app shells individually (never atomic addAll: one
  // failure must not lose the rest). Without this the first visit is
  // uncontrolled, so install -> close -> reopen offline was a cache
  // miss on every route and the browser offline page. Trip
  // placeholders let offline deep links serve the right shell.
  event.waitUntil(
    (async () => {
      // Install runs as soon as the update is seen, before the user
      // accepts it — purge legacy token/ID-bearing keys right away.
      await purgeQueryBearingPageKeys();
      const shells = [
        "/",
        "/home/",
        "/trips/_/lobby/",
        "/trips/_/meetup/",
        "/trips/_/summary/",
      ];
      await Promise.all(
        shells.map(async (path) => {
          try {
            const response = await fetch(path);
            if (response.ok) {
              await putAndTrim(PAGE_CACHE, path, response, PAGE_LIMIT);
            }
          } catch {
            // Best-effort; online navigations refill the cache.
          }
        }),
      );
      try {
        const icon = await fetch("/icons/icon-192.png");
        if (icon.ok) {
          await putAndTrim(
            MEDIA_CACHE,
            "/icons/icon-192.png",
            icon,
            MEDIA_LIMIT,
          );
        }
      } catch {
        // Best-effort.
      }
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => !key.startsWith(VERSION))
            .map((key) => caches.delete(key)),
        );
      } catch (error) {
        // Cleanup failure must not skip claiming open clients.
        console.warn("sw cache cleanup failed", error);
      }
      // The old worker may have re-cached a query/ID-bearing navigation
      // between install and activation; purge again now that this
      // worker controls fetches.
      await purgeQueryBearingPageKeys();
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  // Supabase/API traffic and anything cross-origin: network only.
  if (url.origin !== self.location.origin) return;

  // Hashed build assets are immutable — cache-first is safe and fast.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(
      (async () => {
        const cached = await matchCache(STATIC_CACHE, request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          await putAndTrim(
            STATIC_CACHE,
            request,
            response.clone(),
            STATIC_LIMIT,
          );
        }
        return response;
      })(),
    );
    return;
  }

  // Page navigations: network-first so a fresh deploy is always what
  // the student sees; cache is only an offline fallback.
  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          // Auth callbacks carry PKCE codes; keep them out of the page
          // cache entirely. Every other navigation is keyed by
          // normalized pathname only: query strings carry secrets
          // (family-share ?t= token, ?intent= id) and trip pathnames
          // carry the tripId, none of which must become cache keys;
          // the static shell is identical for every query and trip.
          if (response.ok && !url.pathname.startsWith("/auth/")) {
            await putAndTrim(
              PAGE_CACHE,
              pageCacheKey(url.pathname),
              response.clone(),
              PAGE_LIMIT,
            );
          }
          return response;
        } catch {
          // Normalized match: an offline trip deep link (e.g. a push
          // tap) serves the placeholder shell for its section, not
          // the home shell under the wrong URL (hydration mismatch).
          const cached = await matchCache(
            PAGE_CACHE,
            pageCacheKey(url.pathname),
          );
          if (cached) return cached;
          // trailingSlash caches the shells as /home/ and /, not /home.
          const home =
            (await matchCache(PAGE_CACHE, "/home/")) ||
            (await matchCache(PAGE_CACHE, "/"));
          if (home) return home;
          throw new Error("offline");
        }
      })(),
    );
  }
  // Icons + lottie (unversioned filenames): stale-while-revalidate so
  // repeat/offline loads are instant but a changed file lands next visit.
  // Manifest/sw.js deliberately stay network-only (update checks).
  if (
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/lottie/")
  ) {
    const network = (async () => {
      // no-cache: the 1-day HTTP freshness on icons otherwise defeats
      // SWR — a changed icon took ~1-2 days to land, not next visit.
      const response = await fetch(request, { cache: "no-cache" });
      // Only cache successes, like every other branch: a transient
      // 404/500 during revalidation must not overwrite the good
      // cached icon/lottie with the error response (SWR would then
      // serve that error first, including offline). The non-ok
      // response still returns to the page when nothing is cached.
      if (response.ok) {
        await putAndTrim(MEDIA_CACHE, request, response.clone(), MEDIA_LIMIT);
      }
      return response;
    })();
    event.waitUntil(network.then(() => undefined, () => undefined));
    event.respondWith(
      (async () => {
        const cached = await matchCache(MEDIA_CACHE, request);
        return cached || network;
      })(),
    );
  }
  // Everything else: plain network.
});

// --- Web Push (2026-12-11) -------------------------------------------------
// Payload from the send-push Edge Function: {title, body, url, tag}.
// Tag per trip/account collapses repeats instead of stacking spam.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: "فير شير", body: event.data ? event.data.text() : "" };
  }
  // Payload shape is not guaranteed (stale sender, truncated JSON that
  // still parses as null/a string/an array): reading .title off null
  // throws and no notification shows at all, and non-string fields
  // would render as "[object Object]". Validate at this boundary,
  // like the OSRM/live-position/inbox payload checks in the app.
  if (!data || typeof data !== "object" || Array.isArray(data)) data = {};
  const str = (value) =>
    typeof value === "string" && value ? value : null;
  const title = str(data.title) || "فير شير";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: str(data.body) || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      dir: "rtl",
      lang: "ar",
      tag: str(data.tag) || "fareshare",
      renotify: true,
      data: { url: str(data.url) || "/home/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // A malformed stored url must not throw and swallow the click.
  let target = new URL("/home/", self.location.origin).href;
  try {
    const targetUrl = new URL(
      (event.notification.data && event.notification.data.url) || "/home/",
      self.location.origin,
    );
    if (targetUrl.origin === self.location.origin) target = targetUrl.href;
  } catch {
    // Keep the /home/ fallback.
  }
  event.waitUntil(
    (async () => {
      let windows = [];
      try {
        windows = await self.clients.matchAll({
          type: "window",
          includeUncontrolled: true,
        });
      } catch {
        // No client list: fall through to openWindow below.
      }
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        try {
          // focus() can reject (discarded client / activation limits)
          // and navigate() rejects on a client this worker does not
          // control — matchAll above deliberately includes uncontrolled
          // clients. Either rejection used to kill the whole handler
          // after the notification had already closed, so the tap did
          // nothing. Try the next client, then openWindow.
          await client.focus();
          if ("navigate" in client) await client.navigate(target);
          return;
        } catch {
          // Partial success (focused but not navigated) still falls
          // through so the target opens instead of stranding the user
          // on the stale page.
        }
      }
      try {
        await self.clients.openWindow(target);
      } catch {
        // Window creation refused; nothing else the worker can do.
      }
    })(),
  );
});

// Browser rotated the subscription: re-subscribe with the same VAPID key
// and let the app re-save it on next open (currentPushState upserts).
self.addEventListener("pushsubscriptionchange", (event) => {
  // Some browsers already created the replacement subscription; there is
  // nothing to re-subscribe, and the app re-saves it on next open.
  if (event.newSubscription) return;
  const key =
    event.oldSubscription &&
    event.oldSubscription.options &&
    event.oldSubscription.options.applicationServerKey;
  // The key is browser-supplied, but an empty/missing one can only make
  // subscribe() reject; bail before that instead.
  if (!key || !key.byteLength) return;
  event.waitUntil(
    (async () => {
      try {
        await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
      } catch {
        // Permission revoked or the key was rejected: the worker cannot
        // recover here, and an unhandled rejection would only surface as
        // a failed waitUntil. The app re-checks push state on next open.
      }
    })(),
  );
});

// Update flow (issue #947): the page's update notice posts this
// when the user accepts the new version; activation then claims
// clients and the page reloads once on controllerchange.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
