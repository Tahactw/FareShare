// Contract: a trip can never advertise more open seats than it
// has (seats_available <= total_seats), a rider_split group is
// exactly 4 slots, destination_label is one of the 8 fixed
// corridors guard_trip_write canonicalizes to, and
// max_wait_minutes stays in the 5..30 picker range the guard
// clamps to. The table CHECKs keep an admin/service write (the
// guard bypass) or a guard replacement from storing the
// incoherent forms reserve/sonar would trust.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219270000_trip_seat_corridor_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("seats_available never exceeds total_seats", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_trips_seats_available_le_total"),
  );
  assert.ok(migration.includes("CHECK (seats_available <= total_seats)"));
});

test("rider_split group is exactly 4 slots", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_trips_split_total_seats"));
  assert.ok(
    migration.includes(
      "CHECK (trip_mode <> 'rider_split' OR total_seats = 4)",
    ),
  );
});

test("destination_label stays in the 8 corridors", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_trips_destination_corridor"),
  );
  for (const label of [
    "مدينة نصر",
    "الكوربة ومصر الجديدة",
    "التجمع الخامس",
    "المعادي",
    "الدقي والزمالك",
    "الرحاب",
    "مدينتي",
    "العبور",
  ]) {
    assert.ok(migration.includes(`'${label}'`), label);
  }
});

test("max_wait_minutes stays in the picker range", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_trips_max_wait_picker"));
  assert.ok(migration.includes("CHECK (max_wait_minutes BETWEEN 5 AND 30)"));
});

test("bundle carries the trip seat/corridor constraints", () => {
  for (const name of [
    "chk_trips_seats_available_le_total",
    "chk_trips_split_total_seats",
    "chk_trips_destination_corridor",
    "chk_trips_max_wait_picker",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
