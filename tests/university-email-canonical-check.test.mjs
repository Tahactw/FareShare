// Contract: university_email only ever holds the canonical
// writer form. guard_profile_university_email rejects anything
// is_university_email() refuses and stores lower(trim(...)),
// onboarding sends trim().toLowerCase(); the table CHECK keeps
// an admin/service write or guard replacement from storing a
// non-university address, a NULL identity, or an
// upper-case/whitespace twin defeating the case-sensitive UNIQUE.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219220000_university_email_canonical_check.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("university_email is pinned to the canonical writer form", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_profiles_university_email_canonical",
    ),
  );
  assert.ok(migration.includes("university_email IS NOT NULL"));
  assert.ok(
    migration.includes(
      "university_email = lower(trim(university_email))",
    ),
  );
  assert.ok(
    migration.includes(
      "university_email ~ '^[^@[:space:]]+@hu\\.edu\\.eg$'",
    ),
  );
});

test("bundle carries the university-email canonical constraint", () => {
  assert.ok(bundle.includes("chk_profiles_university_email_canonical"));
});
