// Contract: legacy trips columns stay at their only writer
// forms at the table -- estimated/actual fare NULL (split
// share is agreed in chat, no platform fare; settlement and
// summary fall back to these columns, so a stored value
// would become an unconsented share) and route_polyline /
// estimated_distance_km NULL (guard-nulls them; intent
// matching still reads the polyline). The CHECKs keep an
// admin/service bypass write or a guard replacement from
// resurrecting values no live writer produces.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219310000_legacy_trip_column_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("no legacy fare columns on trips", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_trips_no_legacy_fare"));
  assert.ok(migration.includes("estimated_total_fare_egp IS NULL"));
  assert.ok(migration.includes("actual_total_fare_egp IS NULL"));
});

test("no legacy route columns on trips", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_trips_no_legacy_route"));
  assert.ok(migration.includes("route_polyline IS NULL"));
  assert.ok(migration.includes("estimated_distance_km IS NULL"));
});

test("bundle carries the legacy trip constraints", () => {
  for (const name of [
    "chk_trips_no_legacy_fare",
    "chk_trips_no_legacy_route",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
