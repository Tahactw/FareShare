// Contract: a driver trip always carries the full frozen
// vehicle snapshot riders identify the car by, and a rider
// split never carries one. guard_trip_write maintains this on
// insert/update; the table CHECK keeps an admin/service write
// or guard replacement from storing a snapshot-less driver
// trip or a split with a plate it never had a car for.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219150000_trip_vehicle_snapshot_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("driver trips require the full vehicle snapshot", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_trips_vehicle_snapshot_coherence",
    ),
  );
  assert.ok(migration.includes("trip_mode = 'driver_carpool'"));
  for (const col of [
    "vehicle_make",
    "vehicle_model",
    "vehicle_model_year",
    "vehicle_color",
    "vehicle_plate_number",
  ]) {
    assert.ok(migration.includes(`${col} IS NOT NULL`), col);
  }
});

test("rider splits carry no vehicle snapshot", () => {
  assert.ok(migration.includes("trip_mode = 'rider_split'"));
  for (const col of [
    "vehicle_make",
    "vehicle_model",
    "vehicle_model_year",
    "vehicle_color",
    "vehicle_plate_number",
  ]) {
    assert.ok(migration.includes(`${col} IS NULL`), col);
  }
});

test("bundle carries the snapshot coherence constraint", () => {
  assert.ok(bundle.includes("chk_trips_vehicle_snapshot_coherence"));
});
