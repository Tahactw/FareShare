// Storage referenced-object rename guard (remy-work 2026-12-18 19:29).
//
// fareshare_uploads_update checked referenced keys only in
// WITH CHECK (the NEW name), so an owner move()/rename of a
// referenced verification doc / subscription proof / refund
// proof / avatar to an unreferenced key passed and dangled the
// row reference -- the DELETE policy's fail-closed protection
// bypassed via UPDATE. Migration 20261218390000 mirrors the
// DELETE referenced checks into USING (the OLD name) and adds
// avatar_key to WITH CHECK. No database connection; live
// behavior is verified with rollback probes when it ships.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");

const sql = read("migrations/20261218390000_storage_referenced_rename_guard.sql");
const bundle = read("supabase/01_schema_bundle.sql");
const storage = read("supabase/02_storage.sql");

const REFS = [
  "SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name",
  "SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name",
  "SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name",
];

function updatePolicies(text) {
  return [...text.matchAll(/CREATE POLICY fareshare_uploads_update[\s\S]*?\n\);/g)].map(
    (m) => m[0],
  );
}

test("migration guards referenced keys on both old and new name", () => {
  const policies = updatePolicies(sql);
  assert.equal(policies.length, 1, "one update policy in migration");
  const [policy] = policies;
  const using = policy.slice(policy.indexOf("USING ("), policy.indexOf("WITH CHECK ("));
  const withCheck = policy.slice(policy.indexOf("WITH CHECK ("));
  for (const ref of REFS) {
    assert.ok(using.includes(ref), `USING (old name) missing ${ref}`);
    assert.ok(withCheck.includes(ref), `WITH CHECK (new name) missing ${ref}`);
  }
  assert.ok(
    withCheck.includes("public.storage_quota_ok(name, metadata)"),
    "quota check kept",
  );
  assert.ok(
    policy.includes("(storage.foldername(name))[2] = auth.uid()::text"),
    "owner-folder check kept",
  );
});

test("bundle and 02_storage carry the rename guard", () => {
  assert.ok(
    bundle.includes("20261218390000_storage_referenced_rename_guard.sql"),
    "bundle missing migration",
  );
  const policies = updatePolicies(storage);
  assert.ok(policies.length >= 2, "both 02_storage update copies present");
  for (const policy of policies) {
    const using = policy.slice(policy.indexOf("USING ("), policy.indexOf("WITH CHECK ("));
    const withCheck = policy.slice(policy.indexOf("WITH CHECK ("));
    for (const ref of REFS) {
      assert.ok(using.includes(ref), `02_storage USING missing ${ref}`);
      assert.ok(withCheck.includes(ref), `02_storage WITH CHECK missing ${ref}`);
    }
  }
});
