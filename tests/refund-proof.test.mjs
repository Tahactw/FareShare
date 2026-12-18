// Refund proof/reference coverage (issue #935): pure helpers plus
// migration contract assertions. No network, no production data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  canCloseRefund,
  normalizeRefundReference,
  refundProofState,
} from "../src/lib/refund-proof.ts";

const base = {
  refund_amount_egp: 96.77,
  refund_sent_at: null,
  refund_reference: null,
  refund_proof_s3_key: null,
  refund_received_at: null,
  refund_disputed_at: null,
};

test("references normalize Arabic-Indic digits and reject garbage", () => {
  assert.equal(normalizeRefundReference(" ١٢٣٤٥٦ "), "123456");
  assert.equal(normalizeRefundReference("IPN-2026/001"), "IPN-2026/001");
  assert.equal(normalizeRefundReference("abc"), null);
  assert.equal(normalizeRefundReference(""), null);
  assert.equal(normalizeRefundReference("ref with spaces inside ok"), null);
  assert.equal(normalizeRefundReference("x".repeat(65)), null);
  assert.equal(normalizeRefundReference("<script>"), null);
});

test("a refund with money owed cannot close bare", () => {
  assert.equal(canCloseRefund(96.77, null, null), false);
  assert.equal(canCloseRefund(96.77, "123456", null), true);
  assert.equal(
    canCloseRefund(96.77, null, "verifications/admin/refund_proof-1.jpg"),
    true,
  );
  assert.equal(canCloseRefund(96.77, "bad ref!", null), false);
  // Zero owed closes without proof (nothing was sent).
  assert.equal(canCloseRefund(0, null, null), true);
  assert.equal(canCloseRefund(null, null, null), true);
});

test("proof states stay honest, including legacy sent rows", () => {
  assert.equal(refundProofState(base), "not_sent");
  assert.equal(
    refundProofState({ ...base, refund_sent_at: "2026-12-18T00:00:00Z" }),
    "legacy_no_proof",
  );
  assert.equal(
    refundProofState({
      ...base,
      refund_sent_at: "2026-12-18T00:00:00Z",
      refund_reference: "123456",
    }),
    "sent_with_proof",
  );
  assert.equal(
    refundProofState({
      ...base,
      refund_sent_at: "2026-12-18T00:00:00Z",
      refund_disputed_at: "2026-12-18T01:00:00Z",
    }),
    "disputed",
  );
  assert.equal(
    refundProofState({
      ...base,
      refund_sent_at: "2026-12-18T00:00:00Z",
      refund_received_at: "2026-12-18T01:00:00Z",
    }),
    "received",
  );
});

test("migration enforces proof in the guard, not just the UI", () => {
  const sql = readFileSync(
    new URL(
      "../migrations/20261218050000_refund_proof_reference.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql, /refund_proof_required/);
  assert.match(sql, /refund_reference_invalid/);
  assert.match(sql, /refund_proof_key_invalid/);
  // Driver confirm/dispute is caller-bound to his own row.
  assert.match(sql, /OLD\.user_id = public\.current_auth_user_id\(\)/);
  // Re-send requires a new reference/proof and is counted.
  assert.match(sql, /refund_send_count := coalesce\(OLD\.refund_send_count, 0\) \+ 1/);
  // Driver may read only his own refund proof object.
  assert.match(sql, /ds\.refund_proof_s3_key = name\s+AND ds\.user_id = auth\.uid\(\)::text/);
  const bundle = readFileSync(
    new URL("../supabase/01_schema_bundle.sql", import.meta.url),
    "utf8",
  );
  assert.ok(
    bundle.includes("migrations/20261218050000_refund_proof_reference.sql"),
  );
});
