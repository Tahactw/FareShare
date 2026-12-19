// Contract: a subscription's status always carries the fields
// that define it -- active/expired carry the paid period,
// proof_submitted carries the proof key and its stamp, and
// cancel_requested/cancelled carry the refund destination,
// amount, days and stamps. guard_driver_subscription_write
// maintains this; the table CHECKs keep an admin/service write
// or guard replacement from storing a period-less active row,
// a proof-less proof_submitted row, or a refund-less cancel.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219160000_subscription_status_coherence_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("active and expired subscriptions carry the paid period", () => {
  assert.ok(migration.includes("chk_driver_subs_status_period"));
  assert.ok(migration.includes("status NOT IN ('active', 'expired')"));
  assert.ok(migration.includes("starts_at IS NOT NULL"));
  assert.ok(migration.includes("expires_at IS NOT NULL"));
});

test("proof_submitted carries the proof key and stamp", () => {
  assert.ok(migration.includes("chk_driver_subs_proof_submitted_proof"));
  assert.ok(migration.includes("status <> 'proof_submitted'"));
  assert.ok(migration.includes("proof_s3_key IS NOT NULL"));
  assert.ok(migration.includes("submitted_at IS NOT NULL"));
});

test("cancel states carry the refund fields and stamps", () => {
  assert.ok(migration.includes("chk_driver_subs_cancel_refund_fields"));
  assert.ok(migration.includes("status <> 'cancel_requested'"));
  assert.ok(migration.includes("status <> 'cancelled'"));
  for (const col of [
    "cancel_requested_at",
    "refund_instapay",
    "refund_amount_egp",
    "refund_days_remaining",
    "refund_sent_at",
    "cancelled_at",
  ]) {
    assert.ok(migration.includes(`${col} IS NOT NULL`), col);
  }
});

test("bundle carries the subscription status coherence checks", () => {
  assert.ok(bundle.includes("chk_driver_subs_status_period"));
  assert.ok(bundle.includes("chk_driver_subs_proof_submitted_proof"));
  assert.ok(bundle.includes("chk_driver_subs_cancel_refund_fields"));
});
