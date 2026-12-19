// Contract: required identity/destination text stays non-blank
// at the table, not only in client writers -- vehicle
// make/model/color/plate, profile full_name/faculty, trip and
// intent destination_label, and the trip vehicle-snapshot text
// whenever present. The CHECKs keep a direct PostgREST or
// bypass write from storing blank text the trust surfaces
// (driver card, lobby header, admin queues, sonar) render.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219330000_required_text_nonblank_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("vehicle identity text is non-blank", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_vehicles_identity_text_nonblank"),
  );
  for (const col of ["make", "model", "color", "plate_number"]) {
    assert.ok(migration.includes(`btrim(${col}) <> ''`), col);
  }
});

test("profile identity text is non-blank", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_profiles_identity_text_nonblank"),
  );
  assert.ok(migration.includes("btrim(full_name) <> ''"));
  assert.ok(migration.includes("btrim(faculty) <> ''"));
});

test("trip and intent destinations are non-blank", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_trips_destination_nonblank"),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_intents_destination_nonblank"),
  );
  assert.ok(migration.includes("CHECK (btrim(destination_label) <> '')"));
});

test("vehicle snapshot text is non-blank when present", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_trips_vehicle_snapshot_text_nonblank",
    ),
  );
  for (const col of [
    "vehicle_make",
    "vehicle_model",
    "vehicle_color",
    "vehicle_plate_number",
  ]) {
    assert.ok(migration.includes(`btrim(${col}) <> ''`), col);
  }
});

test("bundle carries the non-blank constraints", () => {
  for (const name of [
    "chk_vehicles_identity_text_nonblank",
    "chk_profiles_identity_text_nonblank",
    "chk_trips_destination_nonblank",
    "chk_trips_vehicle_snapshot_text_nonblank",
    "chk_intents_destination_nonblank",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
