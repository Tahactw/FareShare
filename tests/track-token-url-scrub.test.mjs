// Track share-token URL scrub (issue #1416): /trips/track/?t=<token>
// must not leave the live-location share token in the address bar or
// browser history. Contract: the token is captured into the in-memory
// ref first, then history.replaceState rewrites the URL without `t`
// (other params preserved), polling is unchanged, and the token is
// never parked in sessionStorage/localStorage.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/trips/track/page.tsx", import.meta.url),
  "utf8",
);

test("token is captured into the ref before the URL is scrubbed", () => {
  const captureAt = page.indexOf('tokenRef.current =');
  const scrubAt = page.indexOf("window.history.replaceState");
  assert.ok(captureAt !== -1, "token capture must exist");
  assert.ok(scrubAt !== -1, "history.replaceState scrub must exist");
  assert.ok(scrubAt > captureAt, "scrub must follow capture");
});

test("scrub removes only the t param and keeps the same path", () => {
  assert.match(page, /searchParams\.delete\("t"\)/);
  assert.match(
    page,
    /window\.history\.replaceState\(\s*window\.history\.state,\s*"",\s*`\$\{url\.pathname\}\$\{url\.search\}\$\{url\.hash\}`,?\s*\)/,
  );
});

test("scrub preserves App Router history state, never nulls it", () => {
  assert.doesNotMatch(page, /replaceState\(\s*null/);
});

test("effect re-run on the scrubbed URL cannot wipe the captured token", () => {
  // Capture is conditional on the URL actually carrying a token; the
  // unconditional `?? ""` overwrite would erase the in-memory token
  // when the effect re-runs after the scrub (StrictMode remount).
  assert.match(page, /if \(urlToken\) tokenRef\.current = urlToken;/);
  assert.doesNotMatch(page, /get\("t"\) \?\? ""/);
});

test("token is never parked in web storage", () => {
  assert.doesNotMatch(page, /sessionStorage|localStorage/);
});

test("polling still starts after capture and scrub", () => {
  const scrubAt = page.indexOf("window.history.replaceState");
  assert.ok(scrubAt !== -1, "history.replaceState scrub must exist");
  const triggerAt = page.indexOf("trigger();", scrubAt);
  assert.ok(triggerAt > scrubAt, "trigger must follow the scrub");
});
