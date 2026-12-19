// Contract: a disputed settlement always carries a coherent
// dispute record. Writers maintain this (insert/update guards
// stamp disputer + time + exact pre-dispute status on entering
// disputed, clear all four fields on leaving, store the reason
// trimmed-or-NULL, and preserve only the all-NULL legacy disputed
// shape); the table CHECK keeps an admin/service write or guard
// replacement from storing a stale dispute record on a settled
// row, a half-stamped dispute, a third-party disputer, or a
// from_status contradicting the paid stamp.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219200000_settlement_dispute_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("non-disputed settlements carry no dispute record", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_settlements_dispute_coherence",
    ),
  );
  assert.ok(migration.includes("status <> 'disputed'"));
  assert.ok(migration.includes("dispute_reason IS NULL"));
  assert.ok(migration.includes("disputed_by IS NULL"));
  assert.ok(migration.includes("disputed_at IS NULL"));
  assert.ok(migration.includes("dispute_from_status IS NULL"));
});

test("disputed settlements carry the full record or the legacy empty one", () => {
  assert.ok(migration.includes("status = 'disputed'"));
  assert.ok(migration.includes("disputed_by IN (payer_id, payee_id)"));
  assert.ok(migration.includes("disputed_at IS NOT NULL"));
  assert.ok(migration.includes("dispute_from_status IS NOT NULL"));
});

test("dispute_from_status matches the paid stamp", () => {
  assert.ok(migration.includes("dispute_from_status = 'pending'"));
  assert.ok(migration.includes("payer_marked_paid_at IS NULL"));
  assert.ok(migration.includes("dispute_from_status = 'payer_sent'"));
  assert.ok(migration.includes("payer_marked_paid_at IS NOT NULL"));
});

test("dispute reason is NULL or trimmed non-blank", () => {
  assert.ok(migration.includes("length(btrim(dispute_reason)) > 0"));
  assert.ok(migration.includes("dispute_reason = btrim(dispute_reason)"));
});

test("bundle carries the dispute coherence constraint", () => {
  assert.ok(bundle.includes("chk_settlements_dispute_coherence"));
});
