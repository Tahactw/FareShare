// Contract: faculty stays inside Taha's exact five HU faculties
// at the table, not only in the onboarding/profile pickers --
// a direct PostgREST or bypass write must not store an invented
// faculty the trust surfaces render and same-faculty sonar
// matching then silently misses.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read("migrations/20261219360000_faculty_exact_form_check.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const onboarding = read("src/app/onboarding/page.tsx");
const profile = read("src/app/profile/page.tsx");
const adminTemplate = read("supabase/99_admin_template.sql");
const helpers = read("tests/helpers.mjs");
const journeys = read("tests/08-journeys.mjs");

const FIVE = '("هندسة", "صيدلة", "علاج", "بزنس", "زراعة")';
const FIVE_SQL = "('هندسة', 'صيدلة', 'علاج', 'بزنس', 'زراعة')";

test("both faculty writers offer exactly the five stored values", () => {
  assert.ok(onboarding.includes(`const FACULTIES = [${FIVE.slice(1, -1)}] as const;`));
  assert.ok(profile.includes(`[${FIVE.slice(1, -1)}].map((faculty)`));
});

test("faculty CHECK matches the writer form", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_profiles_faculty_exact"));
  assert.ok(migration.includes(`CHECK (faculty IN ${FIVE_SQL})`));
});

test("bundle carries the faculty CHECK", () => {
  assert.ok(bundle.includes("chk_profiles_faculty_exact"));
  assert.ok(bundle.includes(`faculty IN ${FIVE_SQL}`));
});

test("admin template and DB test helpers write the canonical value", () => {
  for (const src of [adminTemplate, helpers, journeys]) {
    assert.ok(!src.includes('"Engineering"') && !src.includes("'Engineering'"));
  }
  assert.ok(adminTemplate.includes("'هندسة', 'unspecified'"));
  assert.ok(helpers.includes('faculty: "هندسة"'));
  assert.ok(journeys.includes('faculty: "هندسة"'));
});
