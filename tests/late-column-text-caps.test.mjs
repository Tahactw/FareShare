// Contract: columns added after the 2026-12-11 text-cap migrations
// carry CHECK caps at exactly the bounds their guards / source
// columns already enforce (refund reference 64, refund proof key
// 512, resolution note 1000, vehicle snapshot 60/60/60/30 + year).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261218480000_late_column_text_caps.sql");
const bundle = read("supabase/01_schema_bundle.sql");

const CAPS = [
  ["chk_driver_subs_refund_reference_len",
   "CHECK (refund_reference IS NULL OR char_length(refund_reference) <= 64)"],
  ["chk_driver_subs_refund_proof_key_len", "char_length(refund_proof_s3_key) <= 512"],
  ["chk_safety_reports_resolution_note_len",
   "CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000)"],
  ["chk_trips_vehicle_make_len",
   "CHECK (vehicle_make IS NULL OR char_length(vehicle_make) <= 60)"],
  ["chk_trips_vehicle_model_len",
   "CHECK (vehicle_model IS NULL OR char_length(vehicle_model) <= 60)"],
  ["chk_trips_vehicle_color_len",
   "CHECK (vehicle_color IS NULL OR char_length(vehicle_color) <= 60)"],
  ["chk_trips_vehicle_plate_len", "char_length(vehicle_plate_number) <= 30"],
  ["chk_trips_vehicle_model_year", "vehicle_model_year BETWEEN 1960 AND 2100"],
];

test("migration adds every late-column cap, NULL allowed", () => {
  for (const [name, check] of CAPS) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
    assert.ok(migration.includes(check), check);
  }
});

test("bundle carries every cap", () => {
  for (const [name] of CAPS) {
    assert.ok(bundle.includes(`ADD CONSTRAINT ${name}`), name);
  }
});
