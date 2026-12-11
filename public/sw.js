// FareShare service worker — exists for PWA installability (Chrome
// requires a fetch handler) and faster repeat loads of hashed assets.
// It must NEVER serve a stale app: navigations are network-first and
// only fall back to cache when the network is gone; only immutable,
// content-hashed /_next/static/ assets are cache-first. Bump VERSION
// if this file's strategy ever changes.
const VERSION = "fs-sw-v2";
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
  const title = data.title || "فير شير";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      dir: "rtl",
      lang: "ar",
      tag: data.tag || "fareshare",
      renotify: true,
      data: { url: data.url || "/home/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(
    (event.notification.data && event.notification.data.url) || "/home/",
    self.location.origin,
  ).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      for (const client of windows) {
        if (new URL(client.url).origin === self.location.origin) {
          await client.focus();
          if ("navigate" in client) await client.navigate(target);
          return;
        }
      }
      await self.clients.openWindow(target);
    })(),
  );
});

// Browser rotated the subscription: re-subscribe with the same VAPID key
// and let the app re-save it on next open (currentPushState upserts).
self.addEventListener("pushsubscriptionchange", (event) => {
  const key =
    event.oldSubscription &&
    event.oldSubscription.options &&
    event.oldSubscription.options.applicationServerKey;
  if (!key) return;
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    }),
  );
});
