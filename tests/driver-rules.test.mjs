// Regression coverage for verified-driver publishing and the
// subscription-only money model (issue #802). Pure client rules only:
// no network, no production credentials, no production data.
import test from "node:test";
import assert from "node:assert/strict";

import {
  driverPublishable,
  subscriptionStepGate,
} from "../src/lib/driver-eligibility.ts";
import {
  DRIVER_SUBSCRIPTION,
  cairoMonthKey,
  driverGateSubscription,
  refundEstimate,
  subscriptionIsActive,
} from "../src/lib/driver-subscription.ts";
import { PLATFORM_FEE_RATE, platformFeeFor } from "../src/lib/backend.ts";

const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetDays) => new Date(Date.now() + offsetDays * DAY).toISOString();

function sub(overrides = {}) {
  return {
    id: "sub-1",
    user_id: "driver-1",
    amount_egp: 200,
    status: "active",
    proof_s3_key: null,
    rejection_reason: null,
    submitted_at: null,
    reviewed_at: null,
    starts_at: iso(-1),
    expires_at: iso(20),
    coverage_month: null,
    created_at: iso(-1),
    cancel_requested_at: null,
    refund_instapay: null,
    refund_amount_egp: null,
    refund_days_remaining: null,
    refund_sent_at: null,
    cancelled_at: null,
    ...overrides,
  };
}

test("verified-driver publishing requires verified student AND verified car", () => {
  assert.equal(
    driverPublishable({ studentVerified: true, vehicleStatus: "verified" }),
    true,
  );
  assert.equal(
    driverPublishable({ studentVerified: false, vehicleStatus: "verified" }),
    false,
    "unverified student must not publish as a driver",
  );
  assert.equal(
    driverPublishable({ studentVerified: true, vehicleStatus: "pending" }),
    false,
    "pending car must not publish",
  );
  assert.equal(
    driverPublishable({ studentVerified: true, vehicleStatus: null }),
    false,
    "no car must not publish",
  );
  // Unknown/preview state never blocks in the client; the DB guard is
  // the belt that refuses the insert.
  assert.equal(driverPublishable(null), true);
});

test("subscription pay step opens only in gate order driver -> student -> car", () => {
  assert.equal(subscriptionStepGate("pending", "verified", "verified"), "locked_driver");
  assert.equal(subscriptionStepGate("verified", null, "verified"), "locked_student");
  assert.equal(subscriptionStepGate("verified", "verified", null), "locked_no_vehicle");
  assert.equal(subscriptionStepGate("verified", "verified", "rejected"), "locked_vehicle_rejected");
  assert.equal(subscriptionStepGate("verified", "verified", "pending"), "locked_vehicle_pending");
  assert.equal(subscriptionStepGate("verified", "verified", "verified"), "open");
});

test("money model: subscription is 200 EGP and commission is zero", () => {
  assert.equal(DRIVER_SUBSCRIPTION.amountEgp, 200);
  assert.equal(PLATFORM_FEE_RATE, 0, "no commission anywhere");
  assert.equal(platformFeeFor(50), 0);
  assert.equal(platformFeeFor(10.05), 0);
  assert.equal(platformFeeFor(0), 0);
});

test("subscription activity respects future-dated renewals and expiry", () => {
  assert.equal(subscriptionIsActive(sub()), true);
  assert.equal(
    subscriptionIsActive(sub({ starts_at: iso(5), expires_at: iso(35) })),
    false,
    "confirmed early renewal must not activate before its month",
  );
  assert.equal(subscriptionIsActive(sub({ expires_at: iso(-1) })), false);
  assert.equal(subscriptionIsActive(sub({ status: "proof_submitted" })), false);
  assert.equal(subscriptionIsActive(null), false);
});

test("driver gate precedence: covering > cancel > proof > future > inactive", () => {
  const covering = sub({ id: "covering" });
  const cancel = sub({ id: "cancel", status: "cancel_requested" });
  const proof = sub({ id: "proof", status: "proof_submitted" });
  assert.equal(driverGateSubscription([cancel, covering]).state, "active");
  assert.equal(driverGateSubscription([proof, cancel]).state, "cancel_requested");
  assert.equal(driverGateSubscription([proof]).state, "proof_pending");
  assert.equal(driverGateSubscription([]).state, "inactive");
});

test("Cairo month key and refund estimate stay sane", () => {
  // 2026-12-31 23:30 UTC is already 2027-01-01 in Africa/Cairo.
  assert.equal(cairoMonthKey("2026-12-31T23:30:00.000Z"), "2027-01");
  assert.equal(refundEstimate(null), null);
  const estimate = refundEstimate(sub());
  assert.ok(estimate.amountEgp >= 0 && estimate.amountEgp <= 200);
  assert.ok(estimate.daysRemaining <= estimate.daysInMonth);
});
