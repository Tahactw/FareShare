// Contract: a renewal reminder's coverage_month is its
// subscription's coverage month at the table, not only in
// send_subscription_renewal_reminders -- the sole writer
// copies the month from the same active subscription row,
// and UNIQUE (subscription_id, event) dedupe means a
// wrong-month bypass row would claim the threshold slot and
// suppress the real driver's renewal reminder that cycle.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219650000_reminder_coverage_month_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("reminder coverage month is pinned to its subscription", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT driver_subscriptions_id_coverage_month_key",
    ),
  );
  assert.ok(migration.includes("UNIQUE (id, coverage_month)"));
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT subscription_renewal_reminders_coverage_fkey",
    ),
  );
  assert.ok(
    migration.includes("FOREIGN KEY (subscription_id, coverage_month)"),
  );
  assert.ok(
    migration.includes(
      "REFERENCES public.driver_subscriptions(id, coverage_month)",
    ),
  );
  assert.ok(migration.includes("ON UPDATE CASCADE"));
  assert.ok(migration.includes("ON DELETE CASCADE"));
});

test("bundle carries the reminder coverage-month FK", () => {
  assert.ok(bundle.includes("subscription_renewal_reminders_coverage_fkey"));
  assert.ok(bundle.includes("driver_subscriptions_id_coverage_month_key"));
});
