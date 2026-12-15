// Driver subscription activation (Taha, 2026-12-15 voice note):
// car docs + driving license -> Taha personally approves -> driver pays
// a 200 EGP subscription via InstaPay -> admin confirms receipt ->
// driver activated for the subscription period.
//
// SINGLE CONFIG POINT for the unknowns Taha has not answered yet:
// - INSTAPAY_DESTINATION: the handle/number drivers send to. EMPTY on
//   purpose — never invent a payment destination. While empty, the UI
//   shows «هيتم إعلان بيانات الدفع» and proof upload stays available
//   for drivers Taha instructs directly.
// - PERIOD: one semester by default (deck model: 200 EGP/semester).
//   The DB guard sets expires_at = confirm time + 150 days; keep
//   PERIOD_DAYS in sync with migrations/20261215130000.
export const DRIVER_SUBSCRIPTION = {
  amountEgp: 200,
  periodLabel: "الترم الدراسي",
  periodDays: 150,
  instapayDestination: "",
} as const;

export type DriverSubscriptionStatus =
  | "awaiting_payment"
  | "proof_submitted"
  | "active"
  | "rejected"
  | "expired";

export interface DriverSubscription {
  id: string;
  user_id: string;
  amount_egp: number;
  status: DriverSubscriptionStatus;
  proof_s3_key: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  starts_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export function subscriptionIsActive(
  sub: DriverSubscription | null | undefined,
): boolean {
  if (!sub || sub.status !== "active") return false;
  if (!sub.expires_at) return true;
  return new Date(sub.expires_at).getTime() > Date.now();
}
