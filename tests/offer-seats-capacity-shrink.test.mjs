// Matches capacity-shrink clamp (remy-work 2026-12-21, residual of
// pr-watch #1590 which fixed commute/new): while the offer gate is
// blocking, silent refresh polls the car. If the driver reduces
// max_passenger_seats in another tab (decrease keeps verified) and
// the gate then unlocks, hadVehicle=true blocks reseeding, so the
// string offerSeats stayed above the new cap: preview showed a dash
// and submit trapped the driver in a range error until manual edit.
// Fix: on gate load, clamp seats DOWN to the current capacity only —
// never raise, never clobber a within-cap choice, never coerce
// empty/invalid typing.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const matches = readFileSync(
  new URL("../src/app/matches/page.tsx", import.meta.url),
  "utf8",
);

test("matches clamps string offerSeats down, leaving empty/invalid typing alone", () => {
  assert.match(
    matches,
    /else if \(car\) \{\s*\/\/ Capacity shrank[\s\S]*?setOfferSeats\(\(v\) => \{[\s\S]*?Number\.isInteger\(parsed\) && parsed > car\.max_passenger_seats[\s\S]*?\? String\(Math\.max\(1, car\.max_passenger_seats\)\)\s*: v;/,
  );
});

test("clamp logic: down only, within-cap choice untouched", () => {
  const clampMatches = (v, cap) => {
    const parsed = Number(v);
    return Number.isInteger(parsed) && parsed > cap
      ? String(Math.max(1, cap))
      : v;
  };
  assert.equal(clampMatches("4", 2), "2");
  assert.equal(clampMatches("2", 4), "2");
  assert.equal(clampMatches("", 2), ""); // empty typing not coerced to 1
  assert.equal(clampMatches("abc", 2), "abc");
});
