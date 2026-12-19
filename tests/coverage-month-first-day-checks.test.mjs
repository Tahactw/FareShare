// Contract: coverage_month only ever holds the first day of the
// Cairo month a subscription row pays for. The guard stamps
// date_trunc('month', ...) and pins it on update, the reminder
// cron copies it or date_trunc('month', expires_at); the table
// CHECKs keep an admin/service write (the guard returns NEW
// untouched for postgres/service_role) or a guard replacement
// from storing a mid-month value that defeats the
// one-open-row-per-(driver, coverage_month) UNIQUE index and
// splits the renewal-reminder dedupe. NULL stays legal on
// driver_subscriptions (legacy rows; readers coalesce).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219240000_coverage_month_first_day_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("driver_subscriptions coverage_month is NULL or first-of-month", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_driver_subs_coverage_month_first",
    ),
  );
  assert.ok(migration.includes("coverage_month IS NULL"));
  assert.ok(
    migration.includes("extract(day FROM coverage_month) = 1"),
  );
});

test("renewal reminders coverage_month is first-of-month", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_renewal_reminders_coverage_month_first",
    ),
  );
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_renewal_reminders_coverage_month_first",
    ),
  );
});

test("bundle carries both coverage-month constraints", () => {
  assert.ok(bundle.includes("chk_driver_subs_coverage_month_first"));
  assert.ok(
    bundle.includes("chk_renewal_reminders_coverage_month_first"),
  );
});
