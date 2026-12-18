// Issue #933: settlement dispute state machine + receipt + merge.
// Pure functions only: no network, no production data.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  canConfirmSettlement,
  canDisputeSettlement,
  canWaiveSettlement,
  canWithdrawDispute,
  disputeWithdrawTarget,
  normalizeDisputeReason,
  settlementReceipt,
} from "../src/lib/settlement-dispute.ts";
import { mergeSettlements } from "../src/lib/settlement-merge.ts";

const row = (overrides = {}) => ({
  id: "s1",
  trip_id: "trip-1",
  payer_id: "rider-1",
  payee_id: "driver-1",
  status: "pending",
  disputed_by: null,
  dispute_from_status: null,
  payer_marked_paid_at: null,
  ...overrides,
});

test("either party can dispute pending/payer_sent, nobody else can", () => {
  for (const status of ["pending", "payer_sent"]) {
    assert.equal(canDisputeSettlement(row({ status }), "rider-1"), true);
    assert.equal(canDisputeSettlement(row({ status }), "driver-1"), true);
    assert.equal(canDisputeSettlement(row({ status }), "outsider"), false);
    assert.equal(canDisputeSettlement(row({ status }), null), false);
  }
  for (const status of ["disputed", "settled", "waived"]) {
    assert.equal(canDisputeSettlement(row({ status }), "rider-1"), false);
  }
});

test("payee confirms from payer_sent and from disputed, payer never", () => {
  assert.equal(canConfirmSettlement(row({ status: "payer_sent" }), "driver-1"), true);
  assert.equal(canConfirmSettlement(row({ status: "disputed" }), "driver-1"), true);
  assert.equal(canConfirmSettlement(row({ status: "disputed" }), "rider-1"), false);
  assert.equal(canConfirmSettlement(row({ status: "pending" }), "driver-1"), false);
  assert.equal(canConfirmSettlement(row({ status: "settled" }), "driver-1"), false);
});

test("payee can waive pending/payer_sent/disputed, terminal states stay closed", () => {
  for (const status of ["pending", "payer_sent", "disputed"]) {
    assert.equal(canWaiveSettlement(row({ status }), "driver-1"), true);
    assert.equal(canWaiveSettlement(row({ status }), "rider-1"), false);
  }
  for (const status of ["settled", "waived"]) {
    assert.equal(canWaiveSettlement(row({ status }), "driver-1"), false);
  }
});

test("only the disputer withdraws, back to the exact pre-dispute status", () => {
  const byRider = row({
    status: "disputed",
    disputed_by: "rider-1",
    dispute_from_status: "payer_sent",
    payer_marked_paid_at: "2026-12-18T00:00:00Z",
  });
  assert.equal(canWithdrawDispute(byRider, "rider-1"), true);
  assert.equal(canWithdrawDispute(byRider, "driver-1"), false);
  assert.equal(disputeWithdrawTarget(byRider), "payer_sent");

  const byDriver = row({
    status: "disputed",
    disputed_by: "driver-1",
    dispute_from_status: "pending",
  });
  assert.equal(canWithdrawDispute(byDriver, "driver-1"), true);
  assert.equal(disputeWithdrawTarget(byDriver), "pending");

  // Legacy disputed rows carry no metadata: either party may
  // withdraw, target derived from the paid timestamp.
  const legacyPaid = row({
    status: "disputed",
    payer_marked_paid_at: "2026-12-18T00:00:00Z",
  });
  assert.equal(canWithdrawDispute(legacyPaid, "rider-1"), true);
  assert.equal(disputeWithdrawTarget(legacyPaid), "payer_sent");
  assert.equal(disputeWithdrawTarget(row({ status: "disputed" })), "pending");
});

test("dispute reason is trimmed, capped, and empty means null", () => {
  assert.equal(normalizeDisputeReason("  دفعت كاش  "), "دفعت كاش");
  assert.equal(normalizeDisputeReason("   "), null);
  assert.equal(normalizeDisputeReason("x".repeat(400)).length, 280);
});

test("receipt matches server seat math with zero platform fee", () => {
  const receipt = settlementReceipt({
    trip_mode: "driver_carpool",
    seats_reserved: 2,
    price_per_seat_egp: 75,
    gross_amount_egp: 150,
    platform_fee_egp: 0,
    net_payee_amount_egp: 150,
    server_computed: true,
  });
  assert.deepEqual(receipt, {
    seats: 2,
    pricePerSeatEgp: 75,
    grossEgp: 150,
    platformFeeEgp: 0,
    netPayeeEgp: 150,
  });
  // Breakdown that disagrees with the server gross shows no receipt.
  assert.equal(
    settlementReceipt({
      seats_reserved: 2,
      price_per_seat_egp: 75,
      gross_amount_egp: 140,
    }),
    null,
  );
  assert.equal(settlementReceipt(null), null);
  assert.equal(settlementReceipt({ source: "preview" }), null);
});

test("merge does not resurrect a withdrawn dispute from a stale poll", () => {
  const withdrawnLocal = [
    row({ status: "payer_sent", updated_at: "2026-12-18T06:20:00Z" }),
  ];
  const staleDisputed = [
    row({ status: "disputed", updated_at: "2026-12-18T06:19:00Z" }),
  ];
  assert.equal(
    mergeSettlements(withdrawnLocal, staleDisputed, "trip-1")[0].status,
    "payer_sent",
  );
  // A genuinely newer dispute from the other party still lands.
  const freshDisputed = [
    row({ status: "disputed", updated_at: "2026-12-18T06:21:00Z" }),
  ];
  assert.equal(
    mergeSettlements(withdrawnLocal, freshDisputed, "trip-1")[0].status,
    "disputed",
  );
});

test("migration widens the guard and keeps fee at zero", () => {
  const sql = readFileSync(
    new URL(
      "../migrations/20261218140000_settlement_dispute_resolution.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(sql, /dispute_reason/);
  assert.match(sql, /OLD\.status = 'disputed'\s*\n\s*AND NEW\.status IN \('disputed', 'settled', 'waived'\)/);
  assert.match(sql, /NEW\.platform_fee_egp := 0/);
  assert.match(sql, /settlements_notify_dispute/);
  assert.match(sql, /notify_push/);
});
