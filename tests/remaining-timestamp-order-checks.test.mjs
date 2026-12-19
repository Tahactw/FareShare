// Contract: the three timestamp pairs 20261219080000 left in
// the writers are pinned at the table -- a verification review
// stamp never predates the submission, a trip's updated_at
// never predates its creation, and a participant who both
// arrived and boarded boarded at or after arriving (either
// stamp alone stays legitimate).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219560000_remaining_timestamp_order_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const CONSTRAINTS = [
  "chk_verif_subs_reviewed_after_created",
  "chk_trips_updated_after_created",
  "chk_participants_boarded_after_arrived",
];

test("migration adds all three CHECKs idempotently", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
    assert.ok(bundle.includes(name), `bundle missing ${name}`);
  }
  assert.ok(
    bundle.includes("20261219560000_remaining_timestamp_order_checks"),
  );
});

test("review and trip-update stamps never predate creation", () => {
  assert.ok(
    migration.includes(
      "CHECK (reviewed_at IS NULL OR reviewed_at >= created_at)",
    ),
  );
  assert.ok(migration.includes("CHECK (updated_at >= created_at)"));
});

test("boarded-after-arrived only binds when both stamps exist", () => {
  assert.ok(migration.includes("arrived_at IS NULL"));
  assert.ok(migration.includes("boarded_at IS NULL"));
  assert.ok(migration.includes("boarded_at >= arrived_at"));
});
