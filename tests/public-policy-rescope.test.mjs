// Contract: identity-scoped RLS policies must be scoped TO
// authenticated, not TO PUBLIC (the CREATE POLICY default).
// TO PUBLIC matches anon and every future role; the only anon
// policies are the three public-read SELECTs (campuses,
// campus_meetup_points, trips matching), which this migration
// must not touch.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219010000_public_policy_rescope.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const alters = migration.match(/^ALTER POLICY .*$/gm) ?? [];

test("migration re-scopes exactly the 47 public-role policies", () => {
  assert.equal(alters.length, 47);
  assert.equal(new Set(alters).size, 47);
  for (const line of alters) {
    assert.ok(line.endsWith(" TO authenticated;"), line);
  }
});

test("migration covers write policies on private tables", () => {
  for (const needle of [
    "ALTER POLICY trips_insert_verified_creator ON public.trips TO authenticated;",
    "ALTER POLICY safety_reports_update_admin ON public.safety_reports TO authenticated;",
    "ALTER POLICY driver_subscriptions_insert_own ON public.driver_subscriptions TO authenticated;",
    "ALTER POLICY user_profiles_update_own ON public.user_profiles TO authenticated;",
    'ALTER POLICY "Verified students read active matching trips" ON public.trips TO authenticated;',
  ]) {
    assert.ok(migration.includes(needle), needle);
  }
});

test("migration leaves the three anon public-read policies alone", () => {
  for (const anon of [
    "campuses_select_anon",
    "meetup_points_select_anon",
    "trips_select_anon_matching",
  ]) {
    assert.ok(!migration.includes(anon), anon);
  }
  // Role-list change only: no expression or grant changes.
  const statements = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.ok(!/CREATE POLICY|DROP POLICY|GRANT|REVOKE/.test(statements));
});

test("bundle carries the re-scope", () => {
  assert.ok(bundle.includes("20261219010000_public_policy_rescope.sql"));
  assert.ok(
    bundle.includes(
      "ALTER POLICY trips_insert_verified_creator ON public.trips TO authenticated;",
    ),
  );
});
