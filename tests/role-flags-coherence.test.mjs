// Contract: role_flags only ever holds one of the two writer
// forms. guard_profile_insert forces ARRAY['student'],
// guard_profile_update pins it for non-admins, and the admin
// bootstrap sets exactly ARRAY['student','admin']; no code
// writes any other flag. The table CHECK keeps an admin/service
// write or guard replacement from storing an empty/duplicated
// array, a case-typo'd 'Admin' that silently strips admin
// access, or an invented flag later code might trust.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219210000_role_flags_coherence.sql");
const bundle = read("supabase/01_schema_bundle.sql");

test("role_flags is pinned to the two writer forms", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_profiles_role_flags_coherence",
    ),
  );
  assert.ok(migration.includes("role_flags = ARRAY['student']::text[]"));
  assert.ok(
    migration.includes("role_flags = ARRAY['student', 'admin']::text[]"),
  );
});

test("bundle carries the role-flags coherence constraint", () => {
  assert.ok(bundle.includes("chk_profiles_role_flags_coherence"));
});
