// Contract: a verification decision always carries its review
// record. Writers maintain this (insert guard forces pending
// with no review fields, admin update + review RPC set reviewer
// and stamp on both decisions and a non-blank reason only on
// rejection, vehicle guard expires pending rows untouched); the
// table CHECK keeps an admin/service write or writer replacement
// from storing an approved document with no reviewer, a
// rejection with no reason, or a pending/expired row carrying a
// stale review record.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219170000_verification_status_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("pending and expired rows carry no review record", () => {
  assert.ok(
    migration.includes(
      "DROP CONSTRAINT IF EXISTS chk_verif_subs_status_coherence",
    ),
  );
  assert.ok(migration.includes("status IN ('pending', 'expired')"));
  for (const col of ["reviewed_by", "reviewed_at", "rejection_reason"]) {
    assert.ok(migration.includes(`${col} IS NULL`), col);
  }
});

test("approved rows carry reviewer and stamp, no reason", () => {
  assert.ok(migration.includes("status = 'approved'"));
  assert.ok(migration.includes("reviewed_by IS NOT NULL"));
  assert.ok(migration.includes("reviewed_at IS NOT NULL"));
});

test("rejected rows carry reviewer, stamp and a non-blank reason", () => {
  assert.ok(migration.includes("status = 'rejected'"));
  assert.ok(migration.includes("rejection_reason IS NOT NULL"));
  assert.ok(migration.includes("length(btrim(rejection_reason)) > 0"));
});

test("bundle carries the status coherence constraint", () => {
  assert.ok(bundle.includes("chk_verif_subs_status_coherence"));
});
