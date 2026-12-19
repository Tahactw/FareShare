// Contract: a stored subscription period is exactly its
// coverage month (Africa/Cairo) -- starts inside the month,
// expires at next month start minus one second. Period-less
// rows (awaiting/proof/rejected, future renewals) stay legal.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219610000_subscription_period_coverage_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("period/coverage CHECK pins the period to the coverage month", () => {
  assert.ok(
    migration.includes("chk_driver_subs_period_coverage_coherence"),
  );
  assert.ok(migration.includes("starts_at IS NULL"));
  assert.ok(migration.includes("coverage_month IS NOT NULL"));
  assert.ok(
    migration.includes(
      "expires_at = (((coverage_month + interval '1 month')::timestamp)",
    ),
  );
  assert.ok(migration.includes("AT TIME ZONE 'Africa/Cairo') - interval '1 second'"));
});

test("activation writer stores exactly that shape", () => {
  assert.ok(
    bundle.includes(
      "(v_coverage::timestamp AT TIME ZONE 'Africa/Cairo'));",
    ),
  );
  assert.ok(
    bundle.includes(
      "(((v_coverage + interval '1 month')::timestamp)",
    ),
  );
  assert.ok(
    bundle.includes(
      "20261219610000_subscription_period_coverage_coherence",
    ),
  );
  assert.ok(
    bundle.includes("chk_driver_subs_period_coverage_coherence"),
  );
});
