// Contract: private object keys stay owner-prefixed at the
// table, not only in writers/guards -- avatar_key under
// avatars/<uid>/, verification s3_object_key and subscription
// proof_s3_key under verifications/<uid>/..., refund proof
// under verifications/<admin-uuid>/refund_proof-..., and the
// writer-less vehicles.photo_s3_key stays NULL. The CHECKs keep
// an admin/service bypass write or a guard replacement from
// pointing a profile/document/proof at another user's object.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219320000_object_key_owner_prefix_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("avatar key is owner-prefixed", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_profiles_avatar_key_owner_prefix",
    ),
  );
  assert.ok(
    migration.includes(
      "starts_with(avatar_key, 'avatars/' || user_id || '/')",
    ),
  );
});

test("verification key is owner-prefixed", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_verif_subs_key_owner_prefix"),
  );
  assert.ok(
    migration.includes(
      "starts_with(s3_object_key, 'verifications/' || user_id || '/')",
    ),
  );
});

test("subscription proof key is owner-prefixed", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_driver_subs_proof_key_owner_prefix",
    ),
  );
  assert.ok(
    migration.includes(
      "'verifications/' || user_id || '/subscription_proof-'",
    ),
  );
});

test("refund proof key keeps the admin-uploaded form", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_driver_subs_refund_proof_key_form",
    ),
  );
  assert.ok(migration.includes("/refund_proof-.+"));
});

test("legacy vehicle photo key stays NULL", () => {
  assert.ok(
    migration.includes("ADD CONSTRAINT chk_vehicles_no_legacy_photo_key"),
  );
  assert.ok(migration.includes("CHECK (photo_s3_key IS NULL)"));
});

test("bundle carries the object-key constraints", () => {
  for (const name of [
    "chk_profiles_avatar_key_owner_prefix",
    "chk_verif_subs_key_owner_prefix",
    "chk_driver_subs_proof_key_owner_prefix",
    "chk_driver_subs_refund_proof_key_form",
    "chk_vehicles_no_legacy_photo_key",
  ]) {
    assert.ok(bundle.includes(name), name);
  }
});
