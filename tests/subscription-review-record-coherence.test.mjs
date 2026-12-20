// Contract: a driver subscription's review record keeps the
// writer shapes -- reviewer always carries its stamp (stamp
// alone stays legal for the ON DELETE SET NULL reviewer FK),
// rejection always carries a trimmed non-blank reason, and
// awaiting/proof/active/expired rows carry no stale reason.
// cancel_requested/cancelled may keep the renewal-close note.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const migration = read(
  "migrations/20261219580000_subscription_review_record_coherence.sql",
);
const bundle = read("supabase/01_schema_bundle.sql");

test("reviewer/stamp and rejection-reason CHECKs pin the shapes", () => {
  assert.ok(migration.includes("chk_driver_subs_reviewer_stamp"));
  assert.ok(
    migration.includes(
      "CHECK (reviewed_by IS NULL OR reviewed_at IS NOT NULL)",
    ),
  );
  assert.ok(
    migration.includes("chk_driver_subs_rejection_reason_coherence"),
  );
  assert.ok(
    migration.includes(
      "(status <> 'rejected' OR rejection_reason IS NOT NULL)",
    ),
  );
  assert.ok(migration.includes("rejection_reason = btrim(rejection_reason)"));
  assert.ok(
    migration.includes(
      "('awaiting_payment', 'proof_submitted', 'active', 'expired')",
    ),
  );
});

test("writers store exactly those shapes", () => {
  // Insert guard NULLs the whole review record.
  assert.ok(bundle.includes("NEW.reviewed_by := NULL;"));
  assert.ok(bundle.includes("NEW.reviewed_at := NULL;"));
  assert.ok(bundle.includes("NEW.rejection_reason := NULL;"));
  // Decisions stamp reviewer + stamp together.
  assert.ok(
    bundle.includes("NEW.reviewed_by := public.current_auth_user_id();"),
  );
  assert.ok(bundle.includes("NEW.reviewed_at := now();"));
  // Admin rejection always sends a normalized non-blank reason.
  const reason = read("src/lib/rejection-reason.ts");
  assert.ok(reason.includes("stripInvisibleControlsMultiline(raw).trim()"));
  assert.ok(reason.includes("DEFAULT_REJECTION_REASON"));
  assert.ok(
    bundle.includes("20261219580000_subscription_review_record_coherence"),
  );
  assert.ok(bundle.includes("chk_driver_subs_reviewer_stamp"));
});
