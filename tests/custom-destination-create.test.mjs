// Regression (Taha live bug 2026-12-20, issue #1444): creating a
// student group with the «أخرى» written destination («جيزة») failed
// with «حصلت مشكلة وإحنا بنحفظ مشوارك» because #1439 shipped the
// picker client-only: destination_point was sent null (NOT NULL),
// destination_label CHECKs pinned the 8 corridors, guard_trip_write
// raised invalid_destination, and dropoff_label was corridor-pinned.
// Contract: written label (1-50) + pinned campus-area fallback point
// end-to-end (client, guard, CHECKs, bundle).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const page = read("src/app/commute/new/page.tsx");
const migration = read("migrations/20261220140000_custom_destination_fix.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("client sends the pinned fallback point, never null, for أخرى", () => {
  assert.ok(page.includes("const CUSTOM_DESTINATION_POINT = 'POINT(31.34 30.0511)';"));
  assert.ok(!page.includes("setDestinationPoint(null)"));
  assert.ok(page.split("setDestinationPoint(CUSTOM_DESTINATION_POINT)").length - 1 >= 2);
});

test("migration allows written labels on trips, intents, dropoff", () => {
  for (const name of [
    "chk_trips_destination_corridor",
    "chk_intents_destination_corridor",
    "chk_participants_dropoff_corridor",
  ]) {
    assert.ok(migration.includes(name), name);
  }
  assert.ok(migration.includes("char_length(btrim(destination_label)) BETWEEN 1 AND 50"));
});

test("guard pins written labels to the fallback point instead of raising", () => {
  assert.ok(migration.includes("NEW.destination_point := extensions.ST_GeogFromText('POINT(31.34 30.0511)');"));
  assert.ok(migration.includes("ELSE 'POINT(31.34 30.0511)'"));
  // Corridor pinning unchanged.
  assert.ok(migration.includes("WHEN 'مدينة نصر' THEN NEW.destination_point"));
});

test("bundle carries the migration", () => {
  assert.ok(bundle.includes("Custom («أخرى») destination fix"));
  assert.ok(bundle.includes("chk_trips_destination_point_corridor"));
});
