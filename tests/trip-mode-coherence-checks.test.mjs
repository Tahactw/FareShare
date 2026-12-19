// Contract: a trip's mode determines its vehicle/price shape —
// driver_carpool always carries the driver's car and a positive
// cash price per seat; rider_split never carries a vehicle or a
// per-seat price. guard_trip_write and the publish flows already
// enforce this; the table CHECK keeps the guard's admin/service
// bypass (or a future guard replacement) from storing a priceless
// or car-less driver trip, or a split with a vehicle/price.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219120000_trip_mode_coherence_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("migration adds the mode-coherence CHECK idempotently", () => {
  assert.ok(
    migration.includes("DROP CONSTRAINT IF EXISTS chk_trips_mode_coherence"),
  );
  assert.ok(migration.includes("ADD CONSTRAINT chk_trips_mode_coherence"));
  assert.ok(migration.includes("ALTER TABLE public.trips"));
});

test("driver trips require a vehicle and a positive seat price", () => {
  assert.ok(migration.includes("trip_mode = 'driver_carpool'"));
  assert.ok(migration.includes("vehicle_id IS NOT NULL"));
  assert.ok(migration.includes("price_per_seat_egp IS NOT NULL"));
  assert.ok(migration.includes("price_per_seat_egp > 0"));
});

test("rider splits carry no vehicle and no per-seat price", () => {
  assert.ok(migration.includes("trip_mode = 'rider_split'"));
  assert.ok(migration.includes("vehicle_id IS NULL"));
  assert.ok(migration.includes("price_per_seat_egp IS NULL"));
});

test("bundle carries the constraint", () => {
  assert.ok(bundle.includes("chk_trips_mode_coherence"));
});
