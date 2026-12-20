// Family share links carry a revocable token in the query string
// (/trips/track/?t=<48hex>) and /matches/?intent=<id> carries an intent
// id. The service worker used to cache navigations under the full
// request URL, so the token persisted as a Cache Storage key on the
// family member's device past expiry/revocation — the same leak the
// /auth/ exclusion already prevents for PKCE codes. Static-export
// shells never vary by query (the track page reads the token
// client-side after load), so navigations must be cached and matched
// under the pathname only, and legacy query-bearing keys purged.
//
// Same class, path segment edition (issue #1371): the only dynamic
// routes are /trips/<id>/{lobby,meetup,summary}, so a pathname key
// still embeds the tripId in the Cache Storage key name, surviving
// sign-out/account switch on a shared device. Trip navigations must
// be keyed by the placeholder shell (/trips/_/<section>/) at write
// and match time, and legacy ID-bearing keys purged on install. The
// bare /trips/<id>[/] URL (302 to the lobby in _redirects, followed
// by fetch) must normalize to the lobby shell the same way, while
// the static /trips/mine/ and /trips/track/ keys stay untouched.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

test("navigation cache write uses normalized key, never the request", () => {
  assert.doesNotMatch(
    sw,
    /putAndTrim\(\s*PAGE_CACHE,\s*request,/,
    "full request URL (with ?t= token) must not be a page cache key",
  );
  assert.doesNotMatch(
    sw,
    /putAndTrim\(\s*PAGE_CACHE,\s*url\.pathname,/,
    "bare pathname embeds the tripId for /trips/<id>/ routes",
  );
  assert.match(sw, /putAndTrim\(\s*PAGE_CACHE,\s*pageCacheKey\(url\.pathname\),/);
});

test("offline navigation fallback matches the normalized key", () => {
  assert.doesNotMatch(sw, /matchCache\(PAGE_CACHE,\s*request\)/);
  assert.doesNotMatch(sw, /matchCache\(PAGE_CACHE,\s*url\.pathname\)/);
  assert.match(sw, /matchCache\(\s*PAGE_CACHE,\s*pageCacheKey\(url\.pathname\),?\s*\)/);
});

test("legacy query-bearing page cache keys are purged", () => {
  assert.match(sw, /purgeQueryBearingPageKeys/);
  // Purge runs on install (immediate) and activate (after update accept).
  const calls = sw.match(/purgeQueryBearingPageKeys\(\)/g) ?? [];
  assert.ok(calls.length >= 2, "purge must run on install and activate");
});

test("auth navigations stay out of the page cache entirely", () => {
  assert.match(sw, /!url\.pathname\.startsWith\("\/auth\/"\)/);
});

// --- Behavioral harness: run the real worker against a fake
// Cache Storage so write/match/purge keys are observed, not regexed.
const ORIGIN = "https://fare-share.me";

function loadWorker({ fetchImpl, seed = {} } = {}) {
  const stores = new Map(); // cacheName -> Map<absoluteUrl, response>
  const listeners = {};
  const absolute = (request) =>
    new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
  const openCache = async (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name);
    return {
      put: async (request, response) => void store.set(absolute(request), response),
      match: async (request) => store.get(absolute(request)),
      keys: async () => [...store.keys()].map((url) => ({ url })),
      delete: async (key) => store.delete(absolute(key)),
    };
  };
  for (const [name, entries] of Object.entries(seed)) {
    stores.set(name, new Map(Object.entries(entries)));
  }
  const sandbox = {
    console,
    URL,
    fetch: fetchImpl,
    caches: {
      open: openCache,
      keys: async () => [...stores.keys()],
      delete: async (name) => stores.delete(name),
    },
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type, fn) => void (listeners[type] = fn),
      clients: { claim: async () => {}, matchAll: async () => [] },
      registration: { showNotification: async () => {}, pushManager: {} },
      skipWaiting: () => {},
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(sw, sandbox);
  const pageKeys = () =>
    [...(stores.get("fs-sw-v2-pages")?.keys() ?? [])].map(
      (url) => new URL(url).pathname + new URL(url).search,
    );
  return { listeners, stores, pageKeys };
}

const okResponse = (body) => ({
  ok: true,
  status: 200,
  type: "basic",
  body,
  clone() {
    return okResponse(body);
  },
});

async function navigate(worker, path) {
  let responded;
  worker.listeners.fetch({
    request: { method: "GET", mode: "navigate", url: ORIGIN + path },
    respondWith: (promise) => void (responded = promise),
    waitUntil: () => {},
  });
  return responded;
}

test("trip navigation writes only the placeholder key, never the tripId", async () => {
  const worker = loadWorker({
    fetchImpl: async () => okResponse("shell"),
  });
  for (const section of ["lobby", "meetup", "summary"]) {
    await navigate(worker, `/trips/9f2c-real-trip-id/${section}/`);
  }
  // Bare/shared trip URL: _redirects 302s it to the lobby and
  // fetch() follows, so it must land on the lobby placeholder too.
  await navigate(worker, "/trips/9f2c-real-trip-id");
  await navigate(worker, "/trips/9f2c-real-trip-id/");
  await navigate(worker, "/trips/mine/");
  await navigate(worker, "/trips/track/?t=secret-token");
  await navigate(worker, "/matches/?intent=secret-intent");
  assert.deepEqual(worker.pageKeys().sort(), [
    "/matches/",
    "/trips/_/lobby/",
    "/trips/_/meetup/",
    "/trips/_/summary/",
    "/trips/mine/",
    "/trips/track/",
  ]);
});

test("offline trip navigation still serves the placeholder shell", async () => {
  const shell = okResponse("lobby-shell");
  const worker = loadWorker({
    fetchImpl: async () => {
      throw new Error("offline");
    },
    seed: { "fs-sw-v2-pages": { [ORIGIN + "/trips/_/lobby/"]: shell } },
  });
  const response = await navigate(worker, "/trips/some-trip-id/lobby/");
  assert.equal(response.body, "lobby-shell");
  const bare = await navigate(worker, "/trips/some-trip-id/");
  assert.equal(bare.body, "lobby-shell");
});

test("install purges legacy ID-bearing and query-bearing keys, keeps placeholders", async () => {
  const worker = loadWorker({
    fetchImpl: async (path) => okResponse(`shell:${path}`),
    seed: {
      "fs-sw-v2-pages": {
        [ORIGIN + "/trips/old-trip-1/lobby/"]: okResponse("legacy"),
        [ORIGIN + "/trips/old-trip-2/summary"]: okResponse("legacy"),
        [ORIGIN + "/trips/old-trip-3/"]: okResponse("legacy"),
        [ORIGIN + "/trips/old-trip-4"]: okResponse("legacy"),
        [ORIGIN + "/trips/track/?t=secret-token"]: okResponse("legacy"),
        [ORIGIN + "/home/"]: okResponse("home"),
      },
    },
  });
  let installed;
  worker.listeners.install({
    waitUntil: (promise) => void (installed = promise),
  });
  await installed;
  const keys = worker.pageKeys();
  assert.ok(
    keys.every((key) => !key.includes("old-trip") && !key.includes("secret")),
    `legacy keys must be purged, got: ${keys.join(", ")}`,
  );
  assert.ok(keys.includes("/trips/_/lobby/"), "placeholder shell precached");
  assert.ok(keys.includes("/home/"), "non-trip keys untouched");
});
