// Contract: leave-only exit. guard_trip_write must not allow a creator
// direct UPDATE to 'cancelled' (client never sends it; leave_trip is
// the only exit, with succession/cleanup/notification), and
// meetup_point_id must pin outside matching/locked (client gate).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261218270000_leave_only_trip_status.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("direct transitions exclude cancelled, keep lifecycle steps", () => {
  assert.ok(migration.includes("(OLD.status = 'matching' AND NEW.status = 'locked')"));
  assert.ok(migration.includes("(OLD.status = 'locked' AND NEW.status = 'boarding')"));
  assert.ok(!migration.includes("NEW.status IN ('locked', 'cancelled')"));
  assert.ok(!migration.includes("NEW.status IN ('boarding', 'cancelled')"));
  // Bundle keeps history; the new guard is its last definition and
  // must appear after the last cancelled-transition definition.
  assert.ok(
    bundle.lastIndexOf("(OLD.status = 'matching' AND NEW.status = 'locked')") >
      bundle.lastIndexOf("NEW.status IN ('locked', 'cancelled')"),
  );
  // New guard must be the last guard_trip_write definition in bundle.
  assert.ok(
    bundle.indexOf("migrations/20261218270000") >
      bundle.indexOf("migrations/20261217143000"),
    "bundle missing new migration — regenerate with node supabase/bundle.mjs --write",
  );
});

test("meetup point pins outside matching/locked", () => {
  assert.ok(
    migration.includes("OLD.status NOT IN ('matching', 'locked')"),
  );
  assert.ok(bundle.includes("OLD.status NOT IN ('matching', 'locked')"));
});
