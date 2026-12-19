// Contract: settlements never carry commission — platform_fee_egp
// is always 0 and net_payee_amount_egp always equals the gross
// (Taha 2026-12-15: subscription-only revenue, driver keeps 100%).
// The guard triggers already force this; the table CHECK makes a
// future guard replacement unable to silently reintroduce a
// percentage fee (the pre-2026-12-15 guards took 10%).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219110000_settlement_no_commission_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("migration adds the no-commission CHECK idempotently", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_settlements_no_commission",
    ),
  );
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_settlements_no_commission"),
  );
  assert.ok(migration.includes("ALTER TABLE public.settlements"));
});

test("fee is pinned to zero and net equals gross", () => {
  assert.ok(migration.includes("platform_fee_egp = 0"));
  assert.ok(
    migration.includes("net_payee_amount_egp = gross_amount_egp"),
  );
});

test("no percentage fee in the migration SQL (comments excluded)", () => {
  const sql = migration
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");
  assert.ok(!sql.includes("0.10"));
  assert.ok(!/platform_fee_egp\s*=\s*round/.test(migration));
});

test("bundle carries the constraint", () => {
  assert.ok(bundle.includes("chk_settlements_no_commission"));
});
