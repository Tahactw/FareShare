// Issue #953: abandoned boarding/in_progress trips must not lock
// accounts forever. Pure decision logic mirroring
// migrations/20261218010000_boarding_cancel_and_stale_sweep.sql,
// exercised with real timings. DB enforcement is pinned separately in
// server-contracts.test.mjs; no database connection here.
import test from "node:test";
import assert from "node:assert/strict";

import {
  BOARDING_STALE_MS,
  IN_PROGRESS_UNBOARDED_STALE_MS,
  canCancelBoardingTrip,
  isStaleTripSweepable,
} from "../src/lib/trip-lifecycle.ts";

const NOW = Date.parse("2026-12-18T10:00:00+02:00");

test("creator can cancel from boarding only while nobody boarded", () => {
  assert.equal(canCancelBoardingTrip("boarding", false), true);
  assert.equal(
    canCancelBoardingTrip("boarding", true),
    false,
    "a boarded passenger can never be cancelled away",
  );
  assert.equal(canCancelBoardingTrip("in_progress", false), false);
  assert.equal(canCancelBoardingTrip("matching", false), false);
  assert.equal(canCancelBoardingTrip("locked", false), false);
  assert.equal(canCancelBoardingTrip("cancelled", false), false);
  assert.equal(canCancelBoardingTrip("completed", false), false);
});

test("boarding sweep fires at 45 minutes idle, not before", () => {
  const base = { status: "boarding", anyPassengerBoarded: false, nowMs: NOW };
  assert.equal(
    isStaleTripSweepable({ ...base, lastActivityMs: NOW - BOARDING_STALE_MS + 1000 }),
    false,
    "44m59s idle is still a live meetup",
  );
  assert.equal(
    isStaleTripSweepable({ ...base, lastActivityMs: NOW - BOARDING_STALE_MS }),
    true,
    "45m idle with nobody boarded is a ghost trip",
  );
  assert.equal(
    isStaleTripSweepable({ ...base, lastActivityMs: NOW - 6 * 60 * 60 * 1000 }),
    true,
  );
});

test("sweep never touches a genuinely active trip", () => {
  // Recent chat message / live position / boarding all count as
  // activity server-side; the helper sees only the latest timestamp.
  assert.equal(
    isStaleTripSweepable({
      status: "boarding",
      anyPassengerBoarded: false,
      lastActivityMs: NOW - 60 * 1000,
      nowMs: NOW,
    }),
    false,
  );
  assert.equal(
    isStaleTripSweepable({
      status: "in_progress",
      anyPassengerBoarded: false,
      lastActivityMs: NOW - 5 * 60 * 1000,
      nowMs: NOW,
    }),
    false,
    "tracking pings keep an in_progress trip alive",
  );
});

test("in_progress sweep needs 2 hours idle and nobody boarded", () => {
  const base = { status: "in_progress", nowMs: NOW };
  assert.equal(
    isStaleTripSweepable({
      ...base,
      anyPassengerBoarded: false,
      lastActivityMs: NOW - IN_PROGRESS_UNBOARDED_STALE_MS + 1000,
    }),
    false,
  );
  assert.equal(
    isStaleTripSweepable({
      ...base,
      anyPassengerBoarded: false,
      lastActivityMs: NOW - IN_PROGRESS_UNBOARDED_STALE_MS,
    }),
    true,
  );
  assert.equal(
    isStaleTripSweepable({
      ...base,
      anyPassengerBoarded: true,
      lastActivityMs: NOW - 24 * 60 * 60 * 1000,
    }),
    false,
    "boarded passengers go through completion/settlement, never expiry",
  );
});

test("sweep ignores matching/locked/terminal trips and bad timestamps", () => {
  for (const status of ["matching", "locked", "completed", "cancelled"]) {
    assert.equal(
      isStaleTripSweepable({
        status,
        anyPassengerBoarded: false,
        lastActivityMs: NOW - 24 * 60 * 60 * 1000,
        nowMs: NOW,
      }),
      false,
      status,
    );
  }
  assert.equal(
    isStaleTripSweepable({
      status: "boarding",
      anyPassengerBoarded: false,
      lastActivityMs: Number.NaN,
      nowMs: NOW,
    }),
    false,
  );
});
