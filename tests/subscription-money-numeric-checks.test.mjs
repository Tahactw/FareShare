// Contract: the last unbounded numeric columns (subscription
// amount/refund money, refund days/send count, boarding PIN
// attempts) carry CHECKs at exactly the guard/RPC bounds:
// amount = 200 (200 EGP/month, no commission), refund 0..200,
// refund days 0..31, counters non-negative.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219050000_subscription_money_numeric_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const checks = [
  ["chk_driver_subs_amount_200", "amount_egp = 200"],
  [
    "chk_driver_subs_refund_amount_range",
    "refund_amount_egp >= 0 AND refund_amount_egp <= 200",
  ],
  [
    "chk_driver_subs_refund_days_range",
    "refund_days_remaining >= 0 AND refund_days_remaining <= 31",
  ],
  ["chk_driver_subs_refund_send_count_nonneg", "refund_send_count >= 0"],
  ["chk_boarding_pin_attempts_nonneg", "attempts >= 0"],
];

test("migration adds all five numeric checks", () => {
  for (const [name, check] of checks) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
    assert.ok(migration.includes(check), check);
  }
});

test("bundle carries the constraints", () => {
  for (const [name, check] of checks) {
    const last = bundle.lastIndexOf(name);
    assert.ok(last > -1, `${name} present in bundle`);
    assert.ok(bundle.slice(last, last + 400).includes(check), check);
  }
});
