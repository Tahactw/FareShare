// Issue #1430: the service worker's page cache (fs-sw-v2-pages in
// public/sw.js) survived sign-out / account switch. Its keys are up
// to 30 normalized pathnames — a visited-route history (e.g.
// /profile/, /driver/…, /admin/verifications/) the next person on a
// shared device inherits. Dash's decision: clear only the -pages
// cache at the existing purge sites (page-side caches.delete, no SW
// message); static/media stay so offline installability survives.
// Sign-out sites reach the shared helper through
// releasePushSubscription, the two sign-in completion purges
// (#1366) call it directly. It must never block or fail the purge.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const pageCache = read("src/lib/page-cache.ts");
const push = read("src/lib/push.ts");
const sw = read("public/sw.js");
const authClient = read("src/app/auth/AuthClient.tsx");
const authCallback = read("src/app/auth/callback/page.tsx");
const onboarding = read("src/app/onboarding/page.tsx");
const profile = read("src/app/profile/page.tsx");

const count = (source, pattern) => (source.match(pattern) ?? []).length;
// Purge sites are anchored on the scroll-position purge dispatch:
// exactly the six full-purge sites (profile logout, onboarding x2,
// callback rejection + success, AuthClient sign-in).
const purgeSites = (source) =>
  count(source, /dispatchEvent\(new Event\("fareshare:purge-scroll-positions"\)\)/g);
const releaseCalls = (source) => count(source, /await releasePushSubscription\(\)/g);
const clearCalls = (source) => count(source, /clearPageCache\(\)/g);

test("service worker page cache name still matches the purge target", () => {
  assert.match(sw, /const VERSION = "fs-sw-v2";/);
  assert.match(sw, /const PAGE_CACHE = `\$\{VERSION\}-pages`;/);
});

test("helper deletes only the pages cache, fire-and-forget", () => {
  const start = pageCache.indexOf("export function clearPageCache(): void {");
  assert.ok(start >= 0, "page-cache.ts must export clearPageCache(): void");
  const helper = pageCache.slice(start, pageCache.indexOf("\n}\n", start));
  assert.match(helper, /caches\.delete\("fs-sw-v2-pages"\)/);
  // Static/media must survive: offline installability depends on them.
  assert.doesNotMatch(helper, /fs-sw-v2-static|fs-sw-v2-media/);
  assert.doesNotMatch(helper, /caches\.keys\(\)/);
  // Fire-and-forget with catch: never blocks or fails the purge.
  assert.match(helper, /void caches\.delete/);
  assert.match(helper, /\.catch\(\(\) => \{/);
  // Guarded for browsers/contexts without Cache Storage.
  assert.match(helper, /"caches" in window/);
});

test("release clears the page cache before its early return", () => {
  const releaseAt = push.indexOf("export async function releasePushSubscription()");
  assert.ok(releaseAt >= 0);
  const body = push.slice(releaseAt, releaseAt + 900);
  const clearAt = body.indexOf("clearPageCache();");
  const earlyReturnAt = body.indexOf("!pushSupported()) return true");
  assert.ok(clearAt >= 0, "release must clear the page cache");
  assert.ok(
    earlyReturnAt > clearAt,
    "clear must start before the pushSupported early return and the awaited release (profile hard-navigates after sign-out)",
  );
  assert.match(push, /import \{ clearPageCache \} from "@\/lib\/page-cache";/);
});

test("every purge site clears the page cache", () => {
  // Sign-out sites: coverage via releasePushSubscription.
  assert.equal(purgeSites(profile), 1, "profile: one purge site");
  assert.equal(releaseCalls(profile), 1, "profile logout releases (and so clears)");
  assert.equal(purgeSites(onboarding), 2, "onboarding: two purge sites");
  assert.equal(
    releaseCalls(onboarding),
    2,
    "both onboarding rejection paths release (and so clear)",
  );
  // Callback: rejection via release, sign-in success direct.
  assert.equal(purgeSites(authCallback), 2, "callback: two purge sites");
  assert.equal(releaseCalls(authCallback), 1, "callback rejection releases");
  assert.equal(
    clearCalls(authCallback),
    1,
    "callback sign-in success clears directly",
  );
  assert.match(
    authCallback,
    /import \{ clearPageCache \} from "@\/lib\/page-cache";/,
  );
  // Email sign-in/sign-up completion: direct.
  assert.equal(purgeSites(authClient), 1, "AuthClient: one purge site");
  assert.equal(clearCalls(authClient), 1, "AuthClient sign-in clears directly");
  assert.match(
    authClient,
    /import \{ clearPageCache \} from "@\/lib\/page-cache";/,
  );
});
