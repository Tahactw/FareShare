// Contract: notifications.trip_id and
// driver_subscriptions.reviewed_by were the only reference
// columns in public without a foreign key. The migration adds
// both FKs ON DELETE SET NULL (history rows stay, dead
// references clear) plus partial indexes for delete lookups.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219140000_missing_reference_fks.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("notifications.trip_id references trips, clearing on delete", () => {
  assert.ok(
    migration.includes("DROP CONSTRAINT IF EXISTS notifications_trip_id_fkey"),
  );
  assert.ok(migration.includes("ADD CONSTRAINT notifications_trip_id_fkey"));
  assert.ok(
    migration.includes("FOREIGN KEY (trip_id) REFERENCES public.trips(id)"),
  );
});

test("driver_subscriptions.reviewed_by references user_profiles", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS driver_subscriptions_reviewed_by_fkey",
    ),
  );
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT driver_subscriptions_reviewed_by_fkey",
    ),
  );
  assert.ok(
    migration.includes(
      "FOREIGN KEY (reviewed_by) REFERENCES public.user_profiles(user_id)",
    ),
  );
});

test("both FKs clear the reference instead of blocking deletes", () => {
  const ddl = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  const setNulls = ddl.match(/ON DELETE SET NULL/g) ?? [];
  assert.equal(setNulls.length, 2);
  assert.ok(!migration.includes("ON DELETE CASCADE"));
});

test("partial indexes cover both FK columns", () => {
  assert.ok(migration.includes("idx_notifications_trip_id"));
  assert.ok(migration.includes("WHERE trip_id IS NOT NULL"));
  assert.ok(migration.includes("idx_driver_subscriptions_reviewed_by"));
  assert.ok(migration.includes("WHERE reviewed_by IS NOT NULL"));
});

test("bundle carries both constraints", () => {
  assert.ok(bundle.includes("notifications_trip_id_fkey"));
  assert.ok(bundle.includes("driver_subscriptions_reviewed_by_fkey"));
});
