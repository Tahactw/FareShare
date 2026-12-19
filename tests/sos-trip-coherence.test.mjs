// Contract: an SOS always carries its trip at the table, not
// only in send_trip_sos -- the sole 'sos' writer requires trip
// membership and stamps trip_id on both the safety report and
// the admin notification, while trip_id stays optional for
// general reports and account notifications. The CHECKs keep
// an admin/service bypass write or guard replacement from
// storing a critical SOS with no trip context for triage.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219620000_sos_trip_coherence.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("sos safety report always carries trip_id", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_safety_reports_sos_trip"),
  );
  assert.ok(
    migration.includes("CHECK (category <> 'sos' OR trip_id IS NOT NULL)"),
  );
});

test("sos notification always carries trip_id", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_notifications_sos_trip"));
  assert.ok(
    migration.includes("CHECK (type <> 'sos' OR trip_id IS NOT NULL)"),
  );
});

test("bundle carries the sos trip-coherence constraints", () => {
  for (const name of [
    "chk_safety_reports_sos_trip",
    "chk_notifications_sos_trip",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
