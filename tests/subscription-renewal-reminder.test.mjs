// Renewal reminders (issue #937): pure threshold/date rules plus
// migration contracts. No network, no production data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  cairoDaysRemaining,
  renewalReminderDue,
  subscriptionHasExpired,
} from "../src/lib/subscription-renewal-reminder.ts";

// Paid month = December 2026 Cairo; expires 2026-12-31 23:59:59
// Africa/Cairo = 2026-12-31T21:59:59Z.
const EXPIRES = "2026-12-31T21:59:59.000Z";

function sub(overrides = {}) {
  return {
    id: "sub-dec",
    user_id: "driver-1",
    amount_egp: 200,
    status: "active",
    proof_s3_key: null,
    proof_sha256: null,
    rejection_reason: null,
    submitted_at: null,
    reviewed_at: null,
    starts_at: "2026-11-30T22:00:00.000Z",
    expires_at: EXPIRES,
    coverage_month: "2026-12-01",
    created_at: "2026-12-01T08:00:00.000Z",
    cancel_requested_at: null,
    refund_instapay: null,
    refund_amount_egp: null,
    refund_days_remaining: null,
    refund_sent_at: null,
    cancelled_at: null,
    ...overrides,
  };
}

// Cairo is UTC+2 in December: 07:17 UTC = 09:17 Cairo, same date.
const at = (day) => new Date(`2026-12-${day}T07:17:00.000Z`);

test("thresholds: window opens at 10 days, then 3, then expiry day", () => {
  assert.equal(renewalReminderDue([sub()], at("21")), null, "11 days left");
  assert.deepEqual(renewalReminderDue([sub()], at("22")), {
    event: "renewal_window_open",
    daysRemaining: 10,
    subscriptionId: "sub-dec",
  });
  assert.equal(
    renewalReminderDue([sub()], at("28")).event,
    "renewal_window_open",
    "4 days left still window event",
  );
  assert.deepEqual(renewalReminderDue([sub()], at("29")), {
    event: "three_days_left",
    daysRemaining: 3,
    subscriptionId: "sub-dec",
  });
  assert.deepEqual(renewalReminderDue([sub()], at("31")), {
    event: "expiry_day",
    daysRemaining: 1,
    subscriptionId: "sub-dec",
  });
});

test("most urgent only: first seen at 2 days left is one reminder", () => {
  assert.equal(renewalReminderDue([sub()], at("30")).event, "three_days_left");
});

test("no reminder after expiry or before the month starts", () => {
  assert.equal(
    renewalReminderDue([sub()], new Date("2027-01-01T07:17:00.000Z")),
    null,
  );
  const future = sub({
    starts_at: "2026-12-31T22:00:00.000Z",
    expires_at: "2027-01-31T21:59:59.000Z",
    coverage_month: "2027-01-01",
  });
  assert.equal(renewalReminderDue([future], at("29")), null);
});

test("no reminder when already renewed (paid or proof under review)", () => {
  const paidNext = sub({
    id: "sub-jan",
    starts_at: "2026-12-31T22:00:00.000Z",
    expires_at: "2027-01-31T21:59:59.000Z",
    coverage_month: "2027-01-01",
  });
  assert.equal(renewalReminderDue([sub(), paidNext], at("29")), null);
  const proofNext = sub({
    id: "sub-jan-proof",
    status: "proof_submitted",
    starts_at: null,
    expires_at: null,
    coverage_month: "2027-01-01",
  });
  assert.equal(renewalReminderDue([sub(), proofNext], at("29")), null);
});

test("no reminder while cancellation/refund is in flight", () => {
  const cancel = sub({ id: "sub-cancel", status: "cancel_requested" });
  assert.equal(renewalReminderDue([sub(), cancel], at("29")), null);
});

test("rejected renewal proof still reminds (driver must retry)", () => {
  const rejectedNext = sub({
    id: "sub-jan-rejected",
    status: "rejected",
    starts_at: null,
    expires_at: null,
    coverage_month: "2027-01-01",
  });
  assert.equal(
    renewalReminderDue([sub(), rejectedNext], at("29")).event,
    "three_days_left",
  );
});

test("Cairo date math: UTC evening is already the next Cairo day", () => {
  // 2026-12-28T22:30Z = 2026-12-29 00:30 Cairo -> 3 days left.
  assert.equal(
    cairoDaysRemaining(EXPIRES, new Date("2026-12-28T22:30:00.000Z")),
    3,
  );
  assert.equal(cairoDaysRemaining(null, at("29")), null);
});

test("expired detection for the publish gate and card", () => {
  assert.equal(subscriptionHasExpired(sub(), at("31")), false);
  assert.equal(
    subscriptionHasExpired(sub(), new Date("2027-01-01T07:17:00.000Z")),
    true,
  );
  assert.equal(subscriptionHasExpired(sub({ status: "expired" }), at("22")), true);
  assert.equal(subscriptionHasExpired(null, at("22")), false);
  assert.equal(
    subscriptionHasExpired(sub({ status: "proof_submitted" }), at("22")),
    false,
  );
});

test("migration contracts: dedupe, suppression, schedule, copy", () => {
  const sql = readFileSync(
    new URL(
      "../migrations/20261218160000_subscription_renewal_reminders.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const bundle = readFileSync(
    new URL("../supabase/01_schema_bundle.sql", import.meta.url),
    "utf8",
  );
  assert.ok(bundle.includes(sql.trim()), "bundle carries the migration verbatim");
  assert.match(sql, /UNIQUE \(subscription_id, event\)/);
  assert.match(sql, /ON CONFLICT \(subscription_id, event\) DO NOTHING/);
  assert.match(sql, /status IN \('active', 'proof_submitted'\)/);
  assert.match(sql, /status = 'cancel_requested'/);
  assert.match(sql, /driver_status = 'verified'/);
  assert.match(sql, /Africa\/Cairo/);
  assert.match(sql, /BETWEEN 1 AND 10/);
  assert.match(sql, /notify_push\(/);
  assert.match(sql, /'\/driver\/subscription\/'/);
  assert.match(sql, /cron\.schedule\(/);
  assert.match(sql, /REVOKE ALL ON FUNCTION/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  // Money model stated in the reminder copy, fee never introduced.
  assert.match(sql, /٢٠٠ جنيه/);
  assert.doesNotMatch(sql, /platform_fee/);
});

test("copy accuracy migration: exact days left, no false 'just opened'", () => {
  const sql = readFileSync(
    new URL(
      "../migrations/20261218200000_renewal_reminder_copy_accuracy.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const bundle = readFileSync(
    new URL("../supabase/01_schema_bundle.sql", import.meta.url),
    "utf8",
  );
  assert.ok(bundle.includes(sql.trim()), "bundle carries the migration verbatim");
  // First seen at 2 days left must not claim 3 days remain.
  assert.match(sql, /days_remaining <= 2 THEN 'يومين' ELSE '٣ أيام'/);
  assert.doesNotMatch(sql, /'فاضل ٣ أيام/);
  // First seen inside the window must not claim it just opened.
  assert.match(sql, /تجديد اشتراكك مفتوح/);
  assert.doesNotMatch(sql, /فتح دلوقتي/);
  // Behaviour unchanged: same thresholds, dedupe and suppression.
  assert.match(sql, /BETWEEN 1 AND 10/);
  assert.match(sql, /ON CONFLICT \(subscription_id, event\) DO NOTHING/);
  assert.match(sql, /status = 'cancel_requested'/);
  assert.match(sql, /٢٠٠ جنيه/);
  assert.doesNotMatch(sql, /platform_fee/);
});
