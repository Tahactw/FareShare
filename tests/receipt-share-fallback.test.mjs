// Subscription receipt share fallback (pr-watch 2026-12-21):
// shareReceipt caught EVERY navigator.share rejection and returned
// silently, so a non-dismissal failure (NotAllowedError from a
// permissions policy / lost transient activation, InvalidStateError
// from a double-tap while the sheet is open — the button had no busy
// guard) left a dead button: no copy fallback, no toast. Every other
// share surface (onboarding pass, TripSafetyActions family link,
// lib/trip-share shareTripInvite) distinguishes AbortError — the
// user dismissing the sheet, silent by design — from other errors
// and falls through to the shared copy chain. shareReceipt now does
// the same (name-based check, the trip-share pattern, so plain Error
// objects from older webviews count too) and guards re-entry while a
// share is in flight so the fallback copy cannot fire behind an
// already-open sheet.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const component = readFileSync(
  new URL("../src/components/DriverSubscriptionHistory.tsx", import.meta.url),
  "utf8",
);

function shareReceiptBody(src) {
  const at = src.indexOf("async function shareReceipt(");
  assert.notEqual(at, -1, "missing shareReceipt");
  const end = src.indexOf("\n  }", at);
  assert.notEqual(end, -1, "unterminated shareReceipt");
  return src.slice(at, end);
}

test("receipt share distinguishes dismissal from real share failures", () => {
  const body = shareReceiptBody(component);
  assert.match(body, /catch \(shareError\) \{/);
  // Name-based silent-error helpers (lib/clipboard) own the
  // AbortError / InvalidStateError distinction since remy-work
  // 2026-12-21; see tests/share-abort-busy-guard.test.mjs.
  assert.match(body, /isShareAbortError\(shareError\)/);
  // Non-Abort failures fall through to the copy chain (which toasts
  // success/error honestly) instead of returning silently.
  assert.match(body, /await copyReceipt\(row\);/);
  assert.ok(
    !/catch \{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*return;/.test(body),
    "bare catch-and-return must be gone",
  );
});

test("receipt share guards re-entry while a share is in flight", () => {
  const body = shareReceiptBody(component);
  assert.match(body, /if \(sharingReceiptRef\.current\) return;/);
  assert.match(body, /sharingReceiptRef\.current = true;/);
  assert.match(body, /finally \{/);
  assert.match(body, /sharingReceiptRef\.current = false;/);
});

test("every navigator.share call site handles AbortError distinctly", () => {
  const srcRoot = new URL("../src/", import.meta.url).pathname;
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry)) files.push(path);
    }
  };
  walk(srcRoot);
  const offenders = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    // ShareTripButton delegates to lib/trip-share shareTripInvite,
    // which owns the AbortError distinction there.
    if (
      /navigator\.share\(/.test(text) &&
      !text.includes("isShareAbortError") &&
      !text.includes("shareTripInvite")
    ) {
      offenders.push(file.slice(srcRoot.length));
    }
  }
  assert.deepEqual(offenders, []);
});
