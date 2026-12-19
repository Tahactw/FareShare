// Contract: a trip's vehicle is its creator's own car and its
// meetup point belongs to the trip's campus, pinned at the
// table by composite FKs -- guard_trip_write checks both
// pairings but bypasses postgres/service_role/admin, and the
// insert vehicle snapshot selects by vehicle_id alone, so a
// bypass write could freeze another driver's plate onto a
// trip riders are shown.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219420000_trip_reference_coherence.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const guard = read("migrations/20261217040000_guard_trip_write_merge.sql");

test("guard pairs vehicle with creator and meetup with campus", () => {
  assert.ok(guard.includes("v.driver_id = NEW.creator_id"));
  assert.ok(guard.includes("mp.campus_id = NEW.campus_id"));
});

test("composite FK targets and trip FKs pinned", () => {
  assert.ok(migration.includes("ADD CONSTRAINT vehicles_id_driver_id_key"));
  assert.ok(migration.includes("UNIQUE (id, driver_id)"));
  assert.ok(
    migration.includes("ADD CONSTRAINT campus_meetup_points_id_campus_id_key"),
  );
  assert.ok(migration.includes("UNIQUE (id, campus_id)"));
  assert.ok(migration.includes("FOREIGN KEY (vehicle_id, creator_id)"));
  assert.ok(migration.includes("REFERENCES public.vehicles(id, driver_id)"));
  assert.ok(migration.includes("FOREIGN KEY (meetup_point_id, campus_id)"));
  assert.ok(
    migration.includes(
      "REFERENCES public.campus_meetup_points(id, campus_id)",
    ),
  );
  assert.ok(bundle.includes("20261219420000_trip_reference_coherence"));
  assert.ok(bundle.includes("trips_vehicle_id_fkey"));
  assert.ok(bundle.includes("trips_meetup_point_id_fkey"));
});
