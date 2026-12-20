// #1452: student groups are one step (gather -> close booking).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { tripLifecycleStep } from "../src/lib/trip-lifecycle.ts";

test("student group: only اقفل الحجز, no boarding/start/finish", () => {
  assert.equal(tripLifecycleStep("matching", false, "rider_split")?.next, "locked");
  assert.equal(tripLifecycleStep("locked", false, "rider_split"), null);
  assert.equal(tripLifecycleStep("boarding", false, "rider_split"), null);
  assert.equal(tripLifecycleStep("in_progress", false, "rider_split"), null);
});

test("driver trip keeps full chain", () => {
  assert.equal(tripLifecycleStep("locked", false, "driver_carpool")?.next, "boarding");
  assert.equal(tripLifecycleStep("boarding", false, "driver_carpool")?.next, "in_progress");
  assert.equal(tripLifecycleStep("in_progress", false, "driver_carpool")?.next, "completed");
});

test("lobby gateway card is driver-only, student gets one calm line", () => {
  const lobby = readFileSync("src/app/trips/[id]/lobby/ClientPage.tsx", "utf8");
  assert.ok(lobby.includes("اتجمعتوا خلاص ✓ اطلبوا عربيتكم سوا"));
  assert.ok(lobby.includes("asText(tripRow.trip_mode) === 'driver_carpool' &&"));
});
