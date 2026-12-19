// Contract: destination_point stays the exact corridor point
// for its destination_label at the table, not only in the
// client CORRIDORS list / guard_trip_write -- matching ranks
// by ST_Distance(trip point, intent point), so a forged point
// under a corridor label must not be storable.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219370000_destination_point_corridor_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const commuteNew = read("src/app/commute/new/page.tsx");

const CORRIDORS = [
  ["مدينة نصر", "POINT(31.326 30.0566)", "lat: 30.0566, lng: 31.326"],
  ["الكوربة ومصر الجديدة", "POINT(31.3256 30.0919)", "lat: 30.0919, lng: 31.3256"],
  ["التجمع الخامس", "POINT(31.4289 30.0074)", "lat: 30.0074, lng: 31.4289"],
  ["المعادي", "POINT(31.2769 29.9602)", "lat: 29.9602, lng: 31.2769"],
  ["الدقي والزمالك", "POINT(31.2119 30.0383)", "lat: 30.0383, lng: 31.2119"],
  ["الرحاب", "POINT(31.4873 30.0561)", "lat: 30.0561, lng: 31.4873"],
  ["مدينتي", "POINT(31.63 30.0917)", "lat: 30.0917, lng: 31.63"],
  ["العبور", "POINT(31.4733 30.229)", "lat: 30.2290, lng: 31.4733"],
];

test("client CORRIDORS carry exactly the eight pinned points", () => {
  for (const [label, , clientForm] of CORRIDORS) {
    assert.ok(
      commuteNew.includes(`{ label: '${label}', ${clientForm} }`),
      label,
    );
  }
});

test("both tables pin destination_point to the corridor point", () => {
  for (const constraint of [
    "chk_trips_destination_point_corridor",
    "chk_intents_destination_point_corridor",
  ]) {
    assert.ok(migration.includes(`ADD CONSTRAINT ${constraint}`), constraint);
    assert.ok(bundle.includes(constraint), constraint);
  }
  for (const [label, point] of CORRIDORS) {
    const arm = `WHEN '${label}' THEN '${point}'`;
    // Once per table in the migration, and carried into the bundle.
    assert.equal(migration.split(arm).length - 1, 2, arm);
    assert.ok(bundle.includes(arm), arm);
  }
});
