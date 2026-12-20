// Contract: an open safety report carries no resolution note,
// and any stored note is trimmed and non-blank. The insert
// guard forces the note NULL, the admin client sends
// note.trim() || null only on resolved/dismissed, and no
// transition returns to 'open' -- but the status-coherence
// CHECK left resolution_note unconstrained on open rows.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219530000_safety_report_resolution_note_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const admin = read("src/components/AdminSafetyReports.tsx");
const insertGuard = read(
  "migrations/20261218450000_safety_insert_reported_pin.sql",
);

test("writers only store trimmed notes after triage", () => {
  assert.ok(insertGuard.includes("NEW.resolution_note := NULL"));
  assert.ok(admin.includes("stripInvisibleControlsMultiline(note).trim() || null"));
});

test("resolution-note coherence CHECK pinned in migration and bundle", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_safety_reports_resolution_note_coherence",
    ),
  );
  assert.ok(
    migration.includes("(status <> 'open' OR resolution_note IS NULL)"),
  );
  assert.ok(migration.includes("resolution_note = btrim(resolution_note)"));
  assert.ok(
    bundle.includes(
      "20261219530000_safety_report_resolution_note_coherence",
    ),
  );
  assert.ok(
    bundle.includes("chk_safety_reports_resolution_note_coherence"),
  );
});
