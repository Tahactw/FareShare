// Contract: admin safety-report triage writes directly from the
// client (.update({status, resolution_note}) in
// AdminSafetyReports), so authenticated needs a column-level
// UPDATE grant on exactly those two columns. The RLS policy
// safety_reports_update_admin and guard_safety_report_update
// already gate who may write and what may change; without the
// grant every triage action dies on permission denied first.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218510000_safety_report_admin_update_grant.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("migration grants column-level UPDATE to authenticated only", () => {
  assert.ok(
    migration.includes(
      "GRANT UPDATE (status, resolution_note)\n  ON public.safety_reports TO authenticated;",
    ),
  );
  assert.ok(!migration.includes("TO anon"));
  assert.ok(!/GRANT UPDATE ON/.test(migration));
});

test("bundle carries the grant", () => {
  assert.ok(bundle.includes("GRANT UPDATE (status, resolution_note)"));
});

test("client triage update shape still exists", () => {
  const page = read("src/components/AdminSafetyReports.tsx");
  assert.ok(page.includes('.from("safety_reports")'));
  assert.ok(page.includes(".update(patch)"));
  assert.ok(page.includes("patch.resolution_note"));
});
