// Share-sheet dismissal / in-progress handling (remy-work
// 2026-12-21): receipt share (#1513) and trip invite distinguish a
// dismissed sheet (AbortError, silent) from real failures (copy
// fallback) with a NAME-based check and a busy guard. The two
// residual sites — onboarding pass share and TripSafetyActions
// family-link shareOrCopy — used `instanceof DOMException` (plain
// Error objects from older webviews fell through to copying after
// the user dismissed, putting the live-tracking link on the
// clipboard they chose not to share) and had NO busy guard, so a
// double-tap rejected the second share with InvalidStateError and
// the copy fallback fired behind the still-open sheet. One shared
// name-based helper pair in lib/clipboard now owns both checks at
// every share site; InvalidStateError (a share sheet is already
// open, possibly from another component) is silent too — copying
// behind an open sheet is never the honest outcome.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import {
  isShareAbortError,
  isShareInProgressError,
} from "../src/lib/clipboard.ts";

const read = (rel) =>
  readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("abort check is name-based, not instanceof-based", () => {
  const plain = new Error("dismissed");
  plain.name = "AbortError";
  assert.equal(isShareAbortError(plain), true);
  assert.equal(isShareAbortError({ name: "AbortError" }), true);
  assert.equal(isShareAbortError(new DOMException("x", "AbortError")), true);
  assert.equal(isShareAbortError(new Error("nope")), false);
  assert.equal(isShareAbortError({ name: "NotAllowedError" }), false);
  assert.equal(isShareAbortError(null), false);
  assert.equal(isShareAbortError(undefined), false);
  assert.equal(isShareAbortError("AbortError"), false);
  assert.equal(isShareAbortError(42), false);
});

test("in-progress check matches only InvalidStateError by name", () => {
  const plain = new Error("busy");
  plain.name = "InvalidStateError";
  assert.equal(isShareInProgressError(plain), true);
  assert.equal(
    isShareInProgressError(new DOMException("x", "InvalidStateError")),
    true,
  );
  assert.equal(isShareInProgressError({ name: "AbortError" }), false);
  assert.equal(isShareInProgressError(null), false);
  assert.equal(isShareInProgressError("InvalidStateError"), false);
});

test("no share site re-hand-rolls an instanceof DOMException check", () => {
  const srcRoot = new URL("../src/", import.meta.url).pathname;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry)) {
        if (/instanceof DOMException/.test(readFileSync(path, "utf8"))) {
          offenders.push(path.slice(srcRoot.length));
        }
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(offenders, []);
});

test("every navigator.share site uses the shared silent-error helpers", () => {
  const srcRoot = new URL("../src/", import.meta.url).pathname;
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry)) {
        const text = readFileSync(path, "utf8");
        if (
          /navigator\.share\(/.test(text) &&
          !text.includes("isShareAbortError") &&
          !text.includes("shareTripInvite")
        ) {
          offenders.push(path.slice(srcRoot.length));
        }
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(offenders, []);
});

test("onboarding pass share guards re-entry while in flight", () => {
  const page = read("src/app/onboarding/page.tsx");
  assert.match(page, /passShareBusyRef/);
  assert.match(page, /if \(passShareBusyRef\.current\) return;/);
  assert.match(page, /passShareBusyRef\.current = true;/);
  assert.match(page, /passShareBusyRef\.current = false;/);
  assert.match(page, /isShareAbortError\(shareError\)/);
  assert.match(page, /isShareInProgressError\(shareError\)/);
});

test("family-link shareOrCopy guards re-entry while in flight", () => {
  const safety = read("src/components/TripSafetyActions.tsx");
  const at = safety.indexOf("const shareOrCopy");
  assert.notEqual(at, -1, "missing shareOrCopy");
  const body = safety.slice(at, safety.indexOf("}, [shareUrl, tripId]);", at));
  assert.match(body, /if \(sharingLinkRef\.current === tripId\) return;/);
  assert.match(body, /sharingLinkRef\.current = tripId;/);
  assert.match(body, /sharingLinkRef\.current = null;/);
  assert.match(body, /isShareAbortError\(err\)/);
  assert.match(body, /isShareInProgressError\(err\)/);
});
