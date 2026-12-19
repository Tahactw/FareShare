// Contract: the refund-close record on driver_subscriptions is
// pinned at the table to exactly the forms
// guard_driver_subscription_write stamps -- reference format,
// proof/reference/receipt stamps only on a cancelled row with
// refund_sent_at, received XOR disputed, send count only with
// a send. Legacy sent rows (count 0, no reference) stay legal.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219450000_refund_proof_coherence_checks.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");
const guard = read(
  "migrations/20261218420000_subscription_write_lock.sql",
);
const client = read("src/lib/refund-proof.ts");

test("writer forms are the pinned forms", () => {
  // Guard validates the reference exactly like the CHECK.
  assert.ok(guard.includes("length(NEW.refund_reference) < 4"));
  assert.ok(
    guard.includes("NEW.refund_reference !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'"),
  );
  assert.ok(guard.includes("refund_reference_invalid"));
  // Client mirror uses the same bounds and charset.
  assert.ok(client.includes("normalized.length < 4"));
  assert.ok(client.includes("/^[A-Za-z0-9][A-Za-z0-9._/-]*$/"));
  // Close stamps sent + increments count; confirm/dispute clears
  // the opposite stamp.
  assert.ok(
    guard.includes(
      "NEW.refund_send_count := coalesce(OLD.refund_send_count, 0) + 1",
    ),
  );
  assert.ok(guard.includes("NEW.refund_disputed_at := NULL"));
  assert.ok(guard.includes("NEW.refund_received_at := NULL"));
});

test("refund reference format + proof coherence CHECKs pinned", () => {
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_driver_subs_refund_reference_format",
    ),
  );
  assert.ok(
    migration.includes("char_length(refund_reference) BETWEEN 4 AND 64"),
  );
  assert.ok(
    migration.includes("refund_reference ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$'"),
  );
  assert.ok(
    migration.includes(
      "ADD CONSTRAINT chk_driver_subs_refund_proof_coherence",
    ),
  );
  assert.ok(migration.includes("refund_sent_at IS NULL OR status = 'cancelled'"));
  assert.ok(migration.includes("refund_send_count = 0"));
  assert.ok(
    migration.includes("status = 'cancelled' AND refund_sent_at IS NOT NULL"),
  );
  assert.ok(migration.includes("refund_received_at IS NOT NULL"));
  assert.ok(migration.includes("refund_disputed_at IS NOT NULL"));
  // Legacy sent rows keep count 0 legal: no sent => count >= 1.
  assert.ok(!migration.includes("refund_send_count >= 1"));
  assert.ok(bundle.includes("20261219450000_refund_proof_coherence_checks"));
  assert.ok(bundle.includes("chk_driver_subs_refund_reference_format"));
  assert.ok(bundle.includes("chk_driver_subs_refund_proof_coherence"));
});
