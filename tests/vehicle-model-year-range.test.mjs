// Contract: vehicle model years stay inside the form's writer
// range (1980..next year's model) at the table, not only in the
// client -- on the vehicle row and on the trip snapshot copied
// from it. The CHECKs keep a direct PostgREST or bypass write
// from storing a 2100/1960 "car" the trust surfaces render.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219350000_vehicle_model_year_range.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const form = read("src/app/driver/vehicles/page.tsx");

test("form writer range is 1980 through next year's model", () => {
  assert.ok(form.includes("modelYear < 1980"));
  assert.ok(form.includes("new Date().getFullYear() + 1"));
});

test("vehicle model_year CHECK matches the writer range", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_vehicles_model_year"));
  assert.ok(migration.includes("model_year >= 1980"));
  assert.ok(
    migration.includes(
      "EXTRACT(YEAR FROM now() AT TIME ZONE 'Africa/Cairo')::int + 1",
    ),
  );
  assert.ok(!migration.includes("BETWEEN 1960 AND 2100"));
});

test("trip snapshot model year CHECK matches, nullable", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_trips_vehicle_model_year"),
  );
  assert.ok(migration.includes("vehicle_model_year IS NULL"));
  assert.ok(migration.includes("vehicle_model_year >= 1980"));
});

test("bundle carries the tightened CHECKs", () => {
  assert.ok(bundle.includes("chk_vehicles_model_year"));
  assert.ok(bundle.includes("chk_trips_vehicle_model_year"));
  assert.ok(
    bundle.includes(
      "EXTRACT(YEAR FROM now() AT TIME ZONE 'Africa/Cairo')::int + 1",
    ),
  );
});
