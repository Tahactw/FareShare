// Regression coverage for driver subscription history/receipts (#934).
// Pure helpers only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  SUBSCRIPTION_HISTORY_COLUMNS,
  historyCoverageLabel,
  historyIsConfirmed,
  historyMoney,
  historyStatus,
  mergeHistoryRows,
  receiptReference,
  receiptText,
} from "../src/lib/subscription-history.ts";

const row = (overrides = {}) => ({
  id: "9f2c1a4b-1111-2222-3333-abcdef123456",
  amount_egp: 200,
  status: "expired",
  rejection_reason: null,
  submitted_at: "2026-11-02T10:00:00Z",
  reviewed_at: "2026-11-02T12:00:00Z",
  starts_at: "2026-10-31T22:00:00Z", // 1 Nov Cairo
  expires_at: "2026-11-30T22:00:00Z", // boundary: 1 Dec Cairo
  coverage_month: "2026-11-01",
  created_at: "2026-11-02T10:00:00Z",
  cancel_requested_at: null,
  refund_amount_egp: null,
  refund_days_remaining: null,
  refund_sent_at: null,
  cancelled_at: null,
  ...overrides,
});

test("history query never selects proof key, refund destination, reviewer", () => {
  for (const forbidden of ["proof_s3_key", "proof_sha256", "refund_instapay", "reviewed_by", "user_id"]) {
    assert.ok(!SUBSCRIPTION_HISTORY_COLUMNS.includes(forbidden), forbidden);
  }
  const component = readFileSync(
    new URL("../src/components/DriverSubscriptionHistory.tsx", import.meta.url),
    "utf8",
  );
  assert.match(component, /\.eq\("user_id", userId\)/);
  assert.ok(!component.includes("refund_instapay"));
  assert.ok(!component.includes("proof_s3_key"));
});

test("receipt reference is short, readable, month + id derived", () => {
  assert.equal(receiptReference(row()), "FS-202611-123456");
  assert.match(receiptReference(row({ coverage_month: null })), /^FS-2026(10|11)-123456$/);
});

test("only admin-confirmed cycles get a receipt", () => {
  assert.equal(historyIsConfirmed(row()), true);
  assert.equal(historyIsConfirmed(row({ status: "active" })), true);
  assert.equal(historyIsConfirmed(row({ status: "cancelled" })), true);
  assert.equal(historyIsConfirmed(row({ status: "proof_submitted", reviewed_at: null })), false);
  assert.equal(historyIsConfirmed(row({ status: "rejected" })), false);
  assert.equal(historyIsConfirmed(row({ status: "active", reviewed_at: null })), false);
  // Never-confirmed renewal proof closed by the cancel cascade, then
  // refund-closed by admin: reviewed_at is the refund-closure stamp,
  // starts/expires stay null — no receipt claiming payment confirmed.
  assert.equal(
    historyIsConfirmed(
      row({ status: "cancelled", starts_at: null, expires_at: null, refund_amount_egp: 0 }),
    ),
    false,
  );
  assert.equal(
    historyIsConfirmed(row({ status: "cancel_requested", starts_at: null, expires_at: null })),
    false,
  );
  // A genuinely confirmed cycle later cancelled keeps its receipt.
  assert.equal(historyIsConfirmed(row({ status: "cancelled", refund_amount_egp: 96.67 })), true);
  // Summary reviewed_at label follows the same proof, not just status.
  const component = readFileSync(
    new URL("../src/components/DriverSubscriptionHistory.tsx", import.meta.url),
    "utf8",
  );
  assert.match(component, /\{confirmed \? "تأكيد الدفع:" : "المراجعة:"\}/);
});

test("receipt text carries recorded amount/month/no-commission, no secrets", () => {
  const text = receiptText(
    row({ refund_amount_egp: 96.67, refund_sent_at: "2026-11-20T10:00:00Z" }),
  );
  assert.match(text, /FS-202611-123456/);
  assert.match(text, /٢٠٠ جنيه/);
  assert.match(text, /من غير عمولة على الرحلات/);
  assert.match(text, /الاسترداد: ٩٦٫٦٧ جنيه اتبعت/);
  assert.ok(!text.includes("0151"));
});

test("refund not yet sent reads pending, never as sent (#935 boundary)", () => {
  const text = receiptText(row({ refund_amount_egp: 200, refund_sent_at: null }));
  assert.match(text, /لسه ما اتبعتش/);
});

test("status labels are honest for future, ended-active, rejected", () => {
  const now = new Date("2026-12-18T10:00:00Z");
  assert.equal(
    historyStatus(row({ status: "active", starts_at: "2026-12-31T22:00:00Z", expires_at: "2027-01-31T22:00:00Z" }), now).label,
    "مدفوع ولسه ما بدأش",
  );
  assert.equal(historyStatus(row({ status: "active" }), now).label, "منتهي");
  assert.equal(historyStatus(row({ status: "rejected" }), now).label, "الإيصال ما اتقبلش");
  assert.equal(historyStatus(row({ status: "proof_submitted" }), now).label, "الإيصال قيد المراجعة");
});

test("coverage uses boundary-minus-one-day; legacy rows stay honest", () => {
  assert.match(historyCoverageLabel(row()), /٣٠ نوفمبر/);
  assert.equal(
    historyCoverageLabel(row({ starts_at: null, expires_at: null })),
    "شهر نوفمبر ٢٠٢٦",
  );
  assert.equal(
    historyCoverageLabel(row({ starts_at: null, expires_at: null, coverage_month: null })),
    "فترة التغطية مش متسجلة",
  );
  assert.equal(historyMoney(null), "مش متسجل");
});

test("page merge dedupes by id and keeps newest first", () => {
  const a = row({ id: "a", created_at: "2026-12-01T00:00:00Z" });
  const b = row({ id: "b", created_at: "2026-11-01T00:00:00Z" });
  const bUpdated = row({ id: "b", created_at: "2026-11-01T00:00:00Z", status: "cancelled" });
  const merged = mergeHistoryRows([a, b], [bUpdated]);
  assert.deepEqual(merged.map((r) => r.id), ["a", "b"]);
  assert.equal(merged[1].status, "cancelled");
});
