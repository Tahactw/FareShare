// FareShare service worker — exists for PWA installability (Chrome
// requires a fetch handler) and faster repeat loads of hashed assets.
// It must NEVER serve a stale app: navigations are network-first and
// only fall back to cache when the network is gone; only immutable,
// content-hashed /_next/static/ assets are cache-first. Bump VERSION
// if this file's strategy ever changes.
const VERSION = "fs-sw-v1";
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => !key.startsWith(VERSION))
          .map((key) => caches.delete(key)),
      );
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
        const cache = await caches.open(STATIC_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) cache.put(request, response.clone());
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
          if (response.ok) {
            const cache = await caches.open(PAGE_CACHE);
            cache.put(request, response.clone());
          }
          return response;
        } catch {
          const cache = await caches.open(PAGE_CACHE);
          const cached = await cache.match(request);
          if (cached) return cached;
          // trailingSlash caches the shells as /home/ and /, not /home.
          const home =
            (await cache.match("/home/")) || (await cache.match("/"));
          if (home) return home;
          throw new Error("offline");
        }
      })(),
    );
  }
  // Everything else (icons, manifest, lottie): plain network.
});
