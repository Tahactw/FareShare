// The icons/lottie stale-while-revalidate branch was the only cache
// write in public/sw.js not guarded by response.ok: a transient
// 404/500 during revalidation overwrote the good cached icon/lottie
// with the error response, and SWR then served that error first on
// later visits (including offline) until a successful revalidation
// happened to land. Every putAndTrim call site must sit behind an
// .ok check, like the precache/static/navigation branches always did.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

test("every putAndTrim call site is guarded by an .ok check", () => {
  const calls = [...sw.matchAll(/await putAndTrim\(/g)];
  assert.ok(calls.length >= 5, "expected the known cache write sites");
  for (const call of calls) {
    const before = sw.slice(Math.max(0, call.index - 500), call.index);
    assert.match(
      before,
      /\.ok\b/,
      `putAndTrim at offset ${call.index} has no .ok guard before it`,
    );
  }
});

test("media revalidation still returns the network response uncached on error", () => {
  const media = sw.slice(sw.indexOf('url.pathname.startsWith("/icons/")'));
  assert.match(media, /if \(response\.ok\) \{\s*await putAndTrim\(MEDIA_CACHE/);
  assert.match(media, /return response;/);
});
