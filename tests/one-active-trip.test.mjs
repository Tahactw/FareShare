// Issue #954: one active trip per user — UI-side parsing/liveness
// mirroring reserve_trip_seat (20261218020000). Server enforcement is
// pinned in server-contracts.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  isLiveTripForOneActive,
  parseAlreadyActiveTripId,
} from "../src/lib/one-active-trip.ts";

const NOW = Date.parse("2026-12-18T10:00:00+02:00");
const ID = "123e4567-e89b-12d3-a456-426614174000";

test("already_active_trip error carries the current trip id for switch/link", () => {
  assert.equal(parseAlreadyActiveTripId(`already_active_trip:${ID}`), ID);
  assert.equal(
    parseAlreadyActiveTripId(`P0001: already_active_trip:${ID}`),
    ID,
  );
  assert.equal(parseAlreadyActiveTripId("Insufficient seats available"), null);
  assert.equal(parseAlreadyActiveTripId("already_active_trip:not-a-uuid"), null);
});

test("live definition matches guard_one_active_trip semantics", () => {
  assert.equal(isLiveTripForOneActive("boarding", NOW - 3600e3, NOW), true);
  assert.equal(isLiveTripForOneActive("in_progress", NOW - 3600e3, NOW), true);
  assert.equal(isLiveTripForOneActive("matching", NOW + 60e3, NOW), true);
  assert.equal(
    isLiveTripForOneActive("matching", NOW - 1, NOW),
    false,
    "expired matching trip must not block a new booking",
  );
  assert.equal(isLiveTripForOneActive("locked", NOW, NOW), false);
  assert.equal(isLiveTripForOneActive("completed", NOW + 60e3, NOW), false);
  assert.equal(isLiveTripForOneActive("cancelled", NOW + 60e3, NOW), false);
});

test("matches booking offers one-tap switch on already_active_trip (#954)", () => {
  const page = readFileSync(
    new URL("../src/app/matches/page.tsx", import.meta.url),
    "utf8",
  );
  assert.match(page, /parseAlreadyActiveTripId\(message\)/);
  assert.match(page, /p_replace_trip_id: replaceTripId/);
  assert.match(page, /reserveSeat\(switchOffer\.match, switchOffer\.fromTripId\)/);
});
