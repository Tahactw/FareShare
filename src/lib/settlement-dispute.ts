// Settlement dispute actions (issue #933). Pure helpers shared by
// the trip summary UI and tests; the database guard
// (migrations/20261218140000_settlement_dispute_resolution.sql) is
// the authority — these only decide which buttons to offer so no
// button leads to a silently reverted transition.
//
// State machine (party actions):
//   pending    -> payer_sent (payer) | disputed (either) | waived (payee)
//   payer_sent -> settled (payee) | disputed (either) | waived (payee)
//   disputed   -> settled (payee) | waived (payee)
//                 | back to the pre-dispute status (disputer withdraws)
//   settled / waived are terminal.
// No commission ever: platform_fee_egp stays 0 and the driver keeps
// the full cash fare.

import type { SettlementStatus } from "./settlement-merge";
import { stripInvisibleControlsMultiline } from "./invisible-controls.ts";

export type DisputableSettlement = {
  payer_id: string;
  payee_id: string;
  status: SettlementStatus;
  disputed_by?: string | null;
  dispute_from_status?: string | null;
  payer_marked_paid_at?: string | null;
};

export function isSettlementParty(
  settlement: DisputableSettlement,
  userId: string | null,
): boolean {
  return (
    userId != null &&
    (userId === settlement.payer_id || userId === settlement.payee_id)
  );
}

export function canDisputeSettlement(
  settlement: DisputableSettlement,
  userId: string | null,
): boolean {
  return (
    isSettlementParty(settlement, userId) &&
    (settlement.status === "pending" || settlement.status === "payer_sent")
  );
}

export function canConfirmSettlement(
  settlement: DisputableSettlement,
  userId: string | null,
): boolean {
  return (
    userId != null &&
    userId === settlement.payee_id &&
    (settlement.status === "payer_sent" || settlement.status === "disputed")
  );
}

export function canWaiveSettlement(
  settlement: DisputableSettlement,
  userId: string | null,
): boolean {
  return (
    userId != null &&
    userId === settlement.payee_id &&
    (settlement.status === "pending" ||
      settlement.status === "payer_sent" ||
      settlement.status === "disputed")
  );
}

// Exact status a withdrawal returns to. Legacy disputed rows have
// no dispute_from_status; derive it from the paid timestamp.
export function disputeWithdrawTarget(
  settlement: DisputableSettlement,
): "pending" | "payer_sent" {
  if (
    settlement.dispute_from_status === "pending" ||
    settlement.dispute_from_status === "payer_sent"
  ) {
    return settlement.dispute_from_status;
  }
  return settlement.payer_marked_paid_at ? "payer_sent" : "pending";
}

export function canWithdrawDispute(
  settlement: DisputableSettlement,
  userId: string | null,
): boolean {
  return (
    settlement.status === "disputed" &&
    isSettlementParty(settlement, userId) &&
    (settlement.disputed_by == null || settlement.disputed_by === userId)
  );
}

export const DISPUTE_REASON_MAX = 280;

export function normalizeDisputeReason(reason: string): string | null {
  // Strip bidi/invisible controls (the reason renders to the other
  // settlement party) and cap by code points so the 280 limit
  // never splits a surrogate pair.
  const trimmed = [...stripInvisibleControlsMultiline(reason).trim()]
    .slice(0, DISPUTE_REASON_MAX)
    .join("");
  return trimmed === "" ? null : trimmed;
}

// Receipt lines from the server calculation_breakdown. Returns
// null when the breakdown lacks the driver_carpool seat math, so
// the UI falls back to the plain gross amount instead of inventing
// numbers that could disagree with the server to the piastre.
export function settlementReceipt(breakdown: unknown): {
  seats: number;
  pricePerSeatEgp: number;
  grossEgp: number;
  platformFeeEgp: number;
  netPayeeEgp: number;
} | null {
  if (breakdown == null || typeof breakdown !== "object") return null;
  const record = breakdown as Record<string, unknown>;
  const num = (value: unknown): number | null => {
    const parsed = typeof value === "number" ? value : Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };
  const seats = num(record.seats_reserved);
  const pricePerSeatEgp = num(record.price_per_seat_egp);
  const grossEgp = num(record.gross_amount_egp);
  if (seats == null || pricePerSeatEgp == null || grossEgp == null) {
    return null;
  }
  // The receipt must match the server gross exactly; if the seat
  // math disagrees, show no breakdown rather than a wrong receipt.
  if (Math.abs(seats * pricePerSeatEgp - grossEgp) > 0.005) return null;
  return {
    seats,
    pricePerSeatEgp,
    grossEgp,
    platformFeeEgp: 0,
    netPayeeEgp: grossEgp,
  };
}
