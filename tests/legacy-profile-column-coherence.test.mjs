// Contract: legacy user_profiles columns stay at their only
// writer forms at the table -- phone_verified FALSE (no phone
// verification flow exists), instapay_handle/wallet_phone NULL
// (cash-only: no payout destinations), push_subscription NULL
// (superseded by public.push_subscriptions). The CHECKs keep a
// direct PostgREST write or an admin/service bypass from
// resurrecting values no live writer produces.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219300000_legacy_profile_column_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("phone is never marked verified", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_profiles_phone_not_verified"),
  );
  assert.ok(migration.includes("CHECK (phone_verified = FALSE)"));
});

test("no payout handles on profiles (cash-only)", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_profiles_no_payout_handles"),
  );
  assert.ok(
    migration.includes(
      "CHECK (instapay_handle IS NULL AND wallet_phone IS NULL)",
    ),
  );
});

test("legacy push_subscription stays NULL", () => {
  assert.ok(migration.includes("ADD CONSTRAINT chk_profiles_no_legacy_push"));
  assert.ok(migration.includes("CHECK (push_subscription IS NULL)"));
});

test("bundle carries the legacy profile constraints", () => {
  for (const name of [
    "chk_profiles_phone_not_verified",
    "chk_profiles_no_payout_handles",
    "chk_profiles_no_legacy_push",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
