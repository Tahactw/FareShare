// Scroll-position keys must never persist query secrets.
// SmoothScroll is mounted globally, and /trips/track/?t=<family
// share token> is public — no sign-in, so the sign-out purge never
// fires for a family member. Keying positions by pathname + full
// query persisted the live revocable token (and intent/trip IDs)
// as a sessionStorage key for the whole tab session.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  scrollRouteKey,
  sanitizeStoredPositions,
} from "../src/lib/scroll-positions.ts";

const read = (path) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("secret/ID query params never reach the storage key", () => {
  assert.equal(
    scrollRouteKey("/trips/track/", "?t=0123456789abcdef0123456789abcdef"),
    "/trips/track/",
  );
  assert.equal(
    scrollRouteKey("/matches/", "intent=9f2c1e"),
    "/matches/",
  );
  assert.equal(scrollRouteKey("/safety/", "?trip_id=abc"), "/safety/");
  assert.equal(
    scrollRouteKey("/auth/", "?mode=signin&redirect=%2Ftrips%2Fmine"),
    "/auth/?mode=signin",
  );
  assert.equal(scrollRouteKey("/home/", ""), "/home/");
  assert.equal(scrollRouteKey("/home/", null), "/home/");
});

test("allowlist is exact pairs: user-supplied values do not persist", () => {
  assert.equal(scrollRouteKey("/home/", "?browse=1"), "/home/?browse=1");
  assert.equal(scrollRouteKey("/home/", "?browse=secret"), "/home/");
  assert.equal(scrollRouteKey("/auth/", "?mode=evil"), "/auth/");
  assert.equal(
    scrollRouteKey("/commute/new/", "?mode=drive&destination=secret"),
    "/commute/new/?mode=drive",
  );
  // Canonical allowlist order regardless of URL order.
  assert.equal(
    scrollRouteKey("/x/", "?type=data_request&browse=1"),
    "/x/?browse=1&type=data_request",
  );
  assert.equal(
    scrollRouteKey("/home/", new URLSearchParams("browse=1&t=secret")),
    "/home/?browse=1",
  );
});

test("legacy stored keys are sanitized on load, collisions keep later", () => {
  const { positions, changed } = sanitizeStoredPositions({
    "/trips/track/?t=deadbeef": 120,
    "/home/": 40,
    "/home/?browse=1": 900,
    "/matches/?intent=abc": 55,
    "/matches/": 70,
    "/bad/": "not-a-number",
    "/nan/": Number.NaN,
  });
  assert.equal(changed, true);
  assert.equal(positions.get("/trips/track/"), 120);
  assert.equal(positions.get("/home/"), 40);
  assert.equal(positions.get("/home/?browse=1"), 900);
  // /matches/?intent=abc sanitizes to /matches/, then the later
  // explicit /matches/ entry (more recent save) wins.
  assert.equal(positions.get("/matches/"), 70);
  assert.equal(positions.has("/bad/"), false);
  assert.equal(positions.has("/nan/"), false);
  for (const key of positions.keys()) {
    assert.doesNotMatch(key, /deadbeef|intent|t=/);
  }
});

test("already-clean stored value reports unchanged", () => {
  const { positions, changed } = sanitizeStoredPositions({
    "/home/?browse=1": 10,
    "/trips/mine/": 0,
  });
  assert.equal(changed, false);
  assert.equal(positions.size, 2);
  assert.deepEqual(sanitizeStoredPositions(null), {
    positions: new Map(),
    changed: false,
  });
  assert.equal(sanitizeStoredPositions("junk").changed, true);
});

test("SmoothScroll keys and pop detection both go through the sanitizer", () => {
  const source = read("src/components/SmoothScroll.tsx");
  assert.match(
    source,
    /const routeKey = scrollRouteKey\(pathname, searchParams\);/,
  );
  assert.match(
    source,
    /popUrlRef\.current = scrollRouteKey\(/,
    "popstate must store the same sanitized key shape routeKey uses",
  );
  assert.doesNotMatch(
    source,
    /pathname \+ window\.location\.search|\$\{pathname\}\?\$\{searchParams/,
    "no raw query string may be built into a persisted key",
  );
  assert.match(
    source,
    /sanitizeStoredPositions\(parsed\)/,
    "legacy stored keys must be sanitized on load",
  );
});

test("tripId in the pathname never reaches the storage key", () => {
  const id = "9f2c1e00-1234-4abc-8def-0123456789ab";
  assert.equal(scrollRouteKey(`/trips/${id}/lobby`, ""), "/trips/_/lobby/");
  assert.equal(scrollRouteKey(`/trips/${id}/meetup/`, null), "/trips/_/meetup/");
  assert.equal(
    scrollRouteKey(`/trips/${id}/summary`, "?browse=1"),
    "/trips/_/summary/?browse=1",
  );
  // Bare /trips/<id> redirects to the lobby shell.
  assert.equal(scrollRouteKey(`/trips/${id}`, ""), "/trips/_/lobby/");
  assert.equal(scrollRouteKey(`/trips/${id}/`, ""), "/trips/_/lobby/");
  // Static segments are not trip IDs.
  assert.equal(scrollRouteKey("/trips/mine/", ""), "/trips/mine/");
  assert.equal(scrollRouteKey("/trips/track/", "?t=secret"), "/trips/track/");
  assert.equal(scrollRouteKey("/trips/mine", ""), "/trips/mine");
});

test("legacy stored tripId keys are sanitized on load", () => {
  const id = "9f2c1e00-1234-4abc-8def-0123456789ab";
  const { positions, changed } = sanitizeStoredPositions({
    [`/trips/${id}/lobby`]: 300,
    "/trips/_/lobby/": 120,
    [`/trips/${id}/meetup`]: 45,
  });
  assert.equal(changed, true);
  // Later entry (more recent save) wins the collision.
  assert.equal(positions.get("/trips/_/lobby/"), 120);
  assert.equal(positions.get("/trips/_/meetup/"), 45);
  for (const key of positions.keys()) {
    assert.doesNotMatch(key, /9f2c1e00/);
  }
});
