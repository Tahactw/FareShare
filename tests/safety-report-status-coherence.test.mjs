// Contract: a triaged safety report always carries its review
// record. Writers maintain this (insert guard + SOS RPC create
// open/unreviewed rows, update guard stamps reviewer + time on
// every admin triage and requires a note to resolve a
// data_request, transitions never return to open); the table
// CHECK keeps an admin/service write or writer replacement from
// storing a resolved report with no reviewer, an open report
// with a faked review stamp, or a resolved data_request with
// no record of the manual action taken.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219180000_safety_report_status_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("open reports carry no review record", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_safety_reports_status_coherence",
    ),
  );
  assert.ok(migration.includes("status = 'open'"));
  assert.ok(migration.includes("reviewed_by IS NULL"));
  assert.ok(migration.includes("reviewed_at IS NULL"));
});

test("triaged reports carry reviewer and stamp together", () => {
  assert.ok(
    migration.includes(
      "status IN ('investigating', 'resolved', 'dismissed')",
    ),
  );
  assert.ok(migration.includes("reviewed_by IS NOT NULL"));
  assert.ok(migration.includes("reviewed_at IS NOT NULL"));
});

test("resolved data_request carries a non-blank resolution note", () => {
  assert.ok(migration.includes("category <> 'data_request'"));
  assert.ok(migration.includes("status <> 'resolved'"));
  assert.ok(migration.includes("length(btrim(resolution_note)) > 0"));
});

test("bundle carries the status coherence constraint", () => {
  assert.ok(bundle.includes("chk_safety_reports_status_coherence"));
});
