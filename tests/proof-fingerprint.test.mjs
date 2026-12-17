// Payment-proof fingerprint contract (issue #940).
//
// Pins the database + client pieces that stop the same InstaPay
// screenshot being spent on a second live subscription cycle:
// the unique partial index, the guard trigger requiring/pinning
// the hash, and the client computing + sending it and mapping the
// duplicate rejection. No database connection (see
// server-contracts.test.mjs for the pattern); live behavior is
// verified with rollback probes when the migration ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

test("proof fingerprint is unique across live subscription rows", () => {
  const sql = read(
    "migrations/20261218040000_subscription_proof_fingerprint.sql",
  );
  const bundle = read("supabase/01_schema_bundle.sql");
  for (const needle of [
    "idx_driver_subscriptions_proof_sha256",
    "WHERE proof_sha256 IS NOT NULL AND status <> 'rejected'",
    "proof_fingerprint_required",
    "driver_subscriptions_proof_sha256_guard",
    "NEW.proof_sha256 := OLD.proof_sha256",
  ]) {
    assert.ok(sql.includes(needle), `migration missing ${needle}`);
    assert.ok(bundle.includes(needle), `bundle missing ${needle}`);
  }
});

test("client fingerprints the proof and maps the duplicate rejection", () => {
  const lib = read("src/lib/driver-subscription.ts");
  assert.ok(lib.includes("proofFileSha256"));
  assert.ok(lib.includes('crypto.subtle.digest(\n    "SHA-256"'));
  const card = read("src/components/DriverSubscriptionCard.tsx");
  assert.ok(card.includes("proof_sha256: proofSha256"));
  assert.ok(card.includes("idx_driver_subscriptions_proof_sha256"));
  assert.ok(
    card.includes("الإثبات ده مستخدم قبل كده — ارفع إيصال التحويل الجديد"),
  );
});
