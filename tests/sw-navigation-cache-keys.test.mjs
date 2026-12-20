// Family share links carry a revocable token in the query string
// (/trips/track/?t=<48hex>) and /matches/?intent=<id> carries an intent
// id. The service worker used to cache navigations under the full
// request URL, so the token persisted as a Cache Storage key on the
// family member's device past expiry/revocation — the same leak the
// /auth/ exclusion already prevents for PKCE codes. Static-export
// shells never vary by query (the track page reads the token
// client-side after load), so navigations must be cached and matched
// under the pathname only, and legacy query-bearing keys purged.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

test("navigation cache write uses pathname-only key, never the request", () => {
  assert.doesNotMatch(
    sw,
    /putAndTrim\(\s*PAGE_CACHE,\s*request,/,
    "full request URL (with ?t= token) must not be a page cache key",
  );
  assert.match(sw, /putAndTrim\(\s*PAGE_CACHE,\s*url\.pathname,/);
});

test("offline navigation fallback matches the pathname key", () => {
  assert.doesNotMatch(sw, /matchCache\(PAGE_CACHE,\s*request\)/);
  assert.match(sw, /matchCache\(PAGE_CACHE,\s*url\.pathname\)/);
});

test("legacy query-bearing page cache keys are purged", () => {
  assert.match(sw, /purgeQueryBearingPageKeys/);
  // Purge runs on install (immediate) and activate (after update accept).
  const calls = sw.match(/purgeQueryBearingPageKeys\(\)/g) ?? [];
  assert.ok(calls.length >= 2, "purge must run on install and activate");
  assert.match(sw, /new URL\(key\.url\)\.search/);
});

test("auth navigations stay out of the page cache entirely", () => {
  assert.match(sw, /!url\.pathname\.startsWith\("\/auth\/"\)/);
});
