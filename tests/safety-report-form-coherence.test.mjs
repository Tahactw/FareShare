// Contract: the safety-report form stays coherent at the
// table, not only in writers/guards -- reported_user_id is
// always NULL (no flow names a reported user), SOS is always
// critical, data_request is always medium, and the trimmed
// description is at least 10 chars. The CHECKs keep an
// admin/service bypass write or guard replacement from
// framing a student in the admin queue, skewing triage
// severity, or storing an unactionable empty report.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219340000_safety_report_form_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("reported_user_id is pinned NULL", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_safety_reports_reported_user_null",
    ),
  );
  assert.ok(migration.includes("CHECK (reported_user_id IS NULL)"));
});

test("sos is critical and data_request is medium", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_safety_reports_category_severity",
    ),
  );
  assert.ok(migration.includes("category <> 'sos' OR severity = 'critical'"));
  assert.ok(
    migration.includes(
      "category <> 'data_request' OR severity = 'medium'",
    ),
  );
});

test("description keeps its 10-char trimmed minimum", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_safety_reports_description_min"),
  );
  assert.ok(
    migration.includes("CHECK (char_length(btrim(description)) >= 10)"),
  );
});

test("bundle carries the form-coherence constraints", () => {
  for (const name of [
    "chk_safety_reports_reported_user_null",
    "chk_safety_reports_category_severity",
    "chk_safety_reports_description_min",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
