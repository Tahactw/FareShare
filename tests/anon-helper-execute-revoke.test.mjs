// Contract: anon must not EXECUTE the identity helper
// functions. They were anon-executable only while identity
// RLS policies were scoped TO PUBLIC; after the re-scope to
// authenticated (20261219010000) the remaining anon policies
// call no helper, and get_shared_trip (SECURITY DEFINER,
// anon by design for family share links) must stay callable.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219020000_revoke_anon_helper_execute.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const statements = migration
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("--"))
  .join("\n");

test("migration revokes anon EXECUTE on exactly the four helpers", () => {
  const revokes = statements.match(/^REVOKE .*$/gm) ?? [];
  assert.equal(revokes.length, 4);
  for (const needle of [
    "REVOKE EXECUTE ON FUNCTION public.current_auth_user_id() FROM anon;",
    "REVOKE EXECUTE ON FUNCTION public.current_user_is_admin() FROM anon;",
    "REVOKE EXECUTE ON FUNCTION public.current_user_is_verified() FROM anon;",
    "REVOKE EXECUTE ON FUNCTION public.check_trip_participant(uuid, text, text[]) FROM anon;",
  ]) {
    assert.ok(statements.includes(needle), needle);
  }
});

test("migration keeps authenticated helpers and anon share link", () => {
  assert.ok(!/FROM authenticated/.test(statements));
  assert.ok(!/get_shared_trip/.test(statements));
  assert.ok(!/GRANT|DROP|CREATE/.test(statements));
});

test("bundle carries the revoke", () => {
  assert.ok(bundle.includes("20261219020000_revoke_anon_helper_execute.sql"));
  assert.ok(
    bundle.includes(
      "REVOKE EXECUTE ON FUNCTION public.current_auth_user_id() FROM anon;",
    ),
  );
});
