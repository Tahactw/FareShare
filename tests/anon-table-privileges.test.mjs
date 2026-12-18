// Contract: anon (unauthenticated) must hold no table privileges
// on private tables. The only anon RLS policies are SELECT on
// campuses, campus_meetup_points and trips (public reads); every
// policy on the private tables is uid/admin-bound, so anon grants
// there are pure blast radius if a policy ever slips.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261218530000_revoke_anon_table_privileges.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const PRIVATE_TABLES = [
  "commute_intents",
  "notifications",
  "push_subscriptions",
  "safety_reports",
  "settlements",
  "trip_messages",
  "trip_participants",
  "trip_ratings",
  "user_blocks",
  "user_profiles",
  "vehicles",
  "verification_submissions",
];

test("migration revokes all anon privileges on every private table", () => {
  assert.ok(migration.includes("REVOKE ALL ON TABLE"));
  for (const table of PRIVATE_TABLES) {
    assert.ok(
      migration.includes(`public.${table}`),
      `missing revoke for ${table}`,
    );
  }
  assert.ok(migration.includes("FROM anon;"));
});

test("migration revokes anon writes on trips but keeps public reads", () => {
  assert.ok(
    migration.includes("REVOKE INSERT, DELETE ON TABLE public.trips FROM anon;"),
  );
  // Public-read tables must not be revoked.
  assert.ok(!migration.includes("public.campuses"));
  assert.ok(!migration.includes("public.campus_meetup_points"));
  assert.ok(!/REVOKE[^;]*SELECT[^;]*trips/.test(migration));
});

test("migration touches no authenticated or service_role grants", () => {
  assert.ok(!migration.includes("FROM authenticated"));
  assert.ok(!migration.includes("FROM service_role"));
  assert.ok(!migration.includes("GRANT"));
});

test("bundle carries the revokes", () => {
  assert.ok(bundle.includes("20261218530000_revoke_anon_table_privileges.sql"));
  assert.ok(
    bundle.includes("REVOKE INSERT, DELETE ON TABLE public.trips FROM anon;"),
  );
});
