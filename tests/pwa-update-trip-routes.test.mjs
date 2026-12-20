// PWA update notice trip-route suppression (pr-watch 2026-12-20).
// The notice's stated rule is "never interrupt a trip", but its
// suppression regex listed only lobby/meetup/summary — the family
// live-tracking page (/trips/track/, token link) and the bare
// /trips/<id> redirect still got the fixed bottom banner over the
// live position, and tapping update reloads the page. Every trip
// route except the /trips/mine list must suppress it.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = readFileSync(
  path.join(root, "src/components/PwaUpdateNotice.tsx"),
  "utf8",
);

// Evaluate the actual suppression regex from the component so the
// test tracks the shipped pattern, not a copy of it.
function suppressionRegex() {
  const match = source.match(/if \(\/(.+)\/\.test\(pathname\)\)/);
  assert.ok(match, "trip-route suppression regex not found");
  return new RegExp(match[1]);
}

test("update notice is suppressed on every mid-trip route", () => {
  const suppressed = suppressionRegex();
  for (const pathname of [
    "/trips/abc-123/lobby",
    "/trips/abc-123/lobby/",
    "/trips/abc-123/meetup/",
    "/trips/abc-123/summary/",
    "/trips/abc-123",
    "/trips/abc-123/",
    "/trips/track",
    "/trips/track/",
  ]) {
    assert.equal(suppressed.test(pathname), true, pathname);
  }
});

test("update notice stays eligible off-trip and on the trip list", () => {
  const suppressed = suppressionRegex();
  for (const pathname of [
    "/",
    "/home/",
    "/matches/",
    "/commute/new/",
    "/profile/",
    "/trips/mine",
    "/trips/mine/",
  ]) {
    assert.equal(suppressed.test(pathname), false, pathname);
  }
});
