// Contract: exactly one active host (driver/split_host) per
// trip at the table -- leave-only exit + auto-admin succession
// in leave_trip is not the only guard -- and the driver row
// always carries seats_reserved = 1 (it is not a passenger
// seat), while split_host/rider rows keep their real 1..3.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219390000_one_active_host_driver_seats.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("partial unique index pins one active host per trip", () => {
  assert.ok(
    migration.includes(
      "CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_one_active_host",
    ),
  );
  assert.ok(migration.includes("ON public.trip_participants (trip_id)"));
  assert.ok(migration.includes("WHERE role IN ('driver', 'split_host')"));
  assert.ok(
    migration.includes(
      "AND status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')",
    ),
  );
  assert.ok(bundle.includes("idx_participants_one_active_host"));
});

test("driver row seats_reserved is pinned to 1 at the table", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_participants_driver_seats_one",
    ),
  );
  assert.ok(
    migration.includes("CHECK (role <> 'driver' OR seats_reserved = 1)"),
  );
  assert.ok(bundle.includes("chk_participants_driver_seats_one"));
});

test("cancelled/completed hosts stay outside the index (succession)", () => {
  const where = migration.slice(migration.indexOf("WHERE role IN"));
  assert.ok(!where.includes("'cancelled'"));
  assert.ok(!where.includes("'completed'"));
  assert.ok(!where.includes("'no_show'"));
});
