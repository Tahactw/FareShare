// Regression coverage for trip/participant lifecycle and settlement
// eligibility/duplicate prevention on the client (issue #802).
// Pure functions only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import { tripLifecycleStep } from "../src/lib/trip-lifecycle.ts";
import { sonarSeatSlots } from "../src/lib/seat-slots.ts";
import { mergeSettlements } from "../src/lib/settlement-merge.ts";

test("trip lifecycle only moves forward matching -> locked -> boarding -> in_progress -> completed", () => {
  assert.equal(tripLifecycleStep("matching", false)?.next, "locked");
  assert.equal(tripLifecycleStep("locked", false)?.next, "boarding");
  assert.equal(tripLifecycleStep("boarding", false)?.next, "in_progress");
  assert.equal(tripLifecycleStep("in_progress", false)?.next, "completed");
  assert.equal(tripLifecycleStep("completed", false), null, "terminal trip has no next step");
  assert.equal(tripLifecycleStep("cancelled", false), null);
  assert.equal(tripLifecycleStep("unknown", false), null);
});

test("expired matching/locked trips cannot advance, but boarding/in_progress always finish", () => {
  assert.equal(tripLifecycleStep("matching", true), null);
  assert.equal(tripLifecycleStep("locked", true), null);
  assert.equal(tripLifecycleStep("boarding", true)?.next, "in_progress");
  assert.equal(tripLifecycleStep("in_progress", true)?.next, "completed");
});

test("seat slots: rider split is 4 incl. host, driver trip adds the driver", () => {
  assert.deepEqual(sonarSeatSlots(false, 4, 3), { slotCount: 4, occupied: 1 });
  assert.deepEqual(sonarSeatSlots(false, 4, 0), { slotCount: 4, occupied: 4 });
  assert.deepEqual(sonarSeatSlots(true, 3, 3), { slotCount: 4, occupied: 1 });
  assert.deepEqual(sonarSeatSlots(true, 6, 0), { slotCount: 7, occupied: 7 });
  // Corrupt seats_available can never exceed the slot count or drop
  // below the creator who is always in the group.
  assert.deepEqual(sonarSeatSlots(true, 3, 99), { slotCount: 4, occupied: 1 });
  assert.deepEqual(sonarSeatSlots(true, 3, -5), { slotCount: 4, occupied: 4 });
});

const row = (overrides = {}) => ({
  id: "s1",
  trip_id: "trip-1",
  payer_id: "rider-1",
  payee_id: "driver-1",
  status: "pending",
  ...overrides,
});

test("settlement merge never regresses a locally advanced row", () => {
  const local = [row({ status: "payer_sent" })];
  const staleSnapshot = [row({ status: "pending" })];
  assert.equal(mergeSettlements(local, staleSnapshot, "trip-1")[0].status, "payer_sent");

  const settledLocal = [row({ status: "settled" })];
  assert.equal(
    mergeSettlements(settledLocal, [row({ status: "payer_sent" })], "trip-1")[0].status,
    "settled",
  );
});

test("settlement merge keeps a just-inserted local row missing from the snapshot", () => {
  const merged = mergeSettlements([row({ status: "payer_sent" })], [], "trip-1");
  assert.equal(merged.length, 1);
  assert.equal(merged[0].status, "payer_sent");
  // Rows from another trip are never carried over.
  assert.equal(mergeSettlements([row()], [], "trip-2").length, 0);
});

test("settlement merge takes the authoritative row at equal rank (no duplicates)", () => {
  const merged = mergeSettlements(
    [row({ status: "settled" })],
    [row({ status: "waived" })],
    "trip-1",
  );
  assert.equal(merged.length, 1, "same settlement must not duplicate");
  assert.equal(merged[0].status, "waived");
});
