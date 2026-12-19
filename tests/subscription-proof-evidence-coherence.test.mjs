// Contract: a driver subscription's proof evidence keeps the
// writer shapes -- a fingerprint or a submission stamp only
// exists alongside a stored proof object. Key without
// fingerprint (legacy / admin in-person) and key without stamp
// (admin correction) stay legal.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219600000_subscription_proof_evidence_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("proof-evidence CHECK pins fingerprint/stamp to the proof key", () => {
  assert.ok(
    migration.includes("chk_driver_subs_proof_evidence_coherence"),
  );
  assert.ok(migration.includes("proof_s3_key IS NOT NULL"));
  assert.ok(
    migration.includes(
      "OR (proof_sha256 IS NULL AND submitted_at IS NULL)",
    ),
  );
});

test("writers store exactly those shapes", () => {
  // Insert stamps submitted_at exactly when a proof key arrives.
  assert.ok(
    bundle.includes(
      "WHEN NEW.proof_s3_key IS NOT NULL THEN now() ELSE NULL END;",
    ),
  );
  // Fingerprint guard NULLs the hash when there is no proof key.
  assert.ok(bundle.includes("NEW.proof_sha256 := NULL;"));
  assert.ok(
    bundle.includes(
      "20261219600000_subscription_proof_evidence_coherence",
    ),
  );
  assert.ok(
    bundle.includes("chk_driver_subs_proof_evidence_coherence"),
  );
});
