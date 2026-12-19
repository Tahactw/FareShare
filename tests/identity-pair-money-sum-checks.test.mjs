// Contract: identity pairs and the settlement money split are
// table CHECKs, not only guard/RLS-body rules — a settlement can
// never pay yourself, net + fee always equals gross (fee = 0 today,
// NO commission; legacy 10% rows satisfy the same sum), and a
// rating can never rate yourself. user_blocks already had its
// self-block CHECK; these were the remaining pairs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219100000_identity_pair_money_sum_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

const CONSTRAINTS = [
  "chk_settlements_payer_not_payee",
  "chk_settlements_money_sum",
  "chk_trip_ratings_rater_not_ratee",
];

test("migration adds all three CHECKs idempotently", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(migration.includes(`DROP CONSTRAINT IF EXISTS ${name}`), name);
    assert.ok(migration.includes(`ADD CONSTRAINT ${name}`), name);
  }
});

test("identity pairs and money sum are exact", () => {
  assert.ok(migration.includes("CHECK (payer_id <> payee_id)"));
  assert.ok(
    migration.includes(
      "CHECK (net_payee_amount_egp + platform_fee_egp = gross_amount_egp)",
    ),
  );
  assert.ok(migration.includes("CHECK (rater_id <> ratee_id)"));
});

test("bundle carries all three constraints", () => {
  for (const name of CONSTRAINTS) {
    assert.ok(bundle.includes(name), `bundle missing ${name}`);
  }
});
