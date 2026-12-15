// Driver subscription activation (Taha, 2026-12-15 voice notes):
// car docs + driving license -> admin approves -> driver pays the
// monthly subscription via InstaPay -> admin confirms receipt ->
// driver activated for that month.
//
// Money model (Taha, 2026-12-15 12:47 EET): «ما فيش نسبة، هي اشتراك
// في أول الشهر بس، دي الحاجة الوحيدة اللي نكسب منها فلوس». No
// commission on trips at all — the subscription is FareShare's only
// revenue, 200 EGP monthly, renewed at the start of each month. The
// DB guard sets expires_at to the end of the calendar month in which
// the admin confirms (Africa/Cairo); see
// migrations/20261215140000_no_commission_monthly_subscription.sql.
//
// INSTAPAY_DESTINATION: the handle/number drivers send to. EMPTY on
// purpose — never invent a payment destination. While empty, the UI
// shows «هيتم إعلان بيانات الدفع» and proof upload stays available
// for drivers instructed directly.
export const DRIVER_SUBSCRIPTION = {
  amountEgp: 200,
  periodLabel: "الشهر",
  instapayDestination: "",
} as const;

export type DriverSubscriptionStatus =
  | "awaiting_payment"
  | "proof_submitted"
  | "active"
  | "rejected"
  | "expired"
  | "cancel_requested"
  | "cancelled";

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
  // Cancellation with pro-rata refund (Taha, 2026-12-15 12:49 EET:
  // «ممكن يلغي في أي وقت... السبسكريبشن بيتحسب على الشهر واحنا ممكن
  // نرجع له الباقي»). Amount/days are computed server-side by the
  // guard from the paid month's dates; the client only estimates.
  cancel_requested_at: string | null;
  refund_instapay: string | null;
  refund_amount_egp: number | null;
  refund_days_remaining: number | null;
  refund_sent_at: string | null;
  cancelled_at: string | null;
}

export function subscriptionIsActive(
  sub: DriverSubscription | null | undefined,
): boolean {
  if (!sub || sub.status !== "active") return false;
  if (!sub.expires_at) return true;
  return new Date(sub.expires_at).getTime() > Date.now();
}

/** Cairo calendar date parts for a timestamp (subscription months are Cairo months). */
function cairoDateParts(date: Date): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { year: get("year"), month: get("month"), day: get("day") };
}

/**
 * Pro-rata refund estimate for cancelling today, mirroring the server
 * guard exactly: refund = 200 x remaining days / days in the paid
 * month, where remaining days count today through the last paid day
 * inclusive (Africa/Cairo). The server recomputes and stores the real
 * amount when the cancellation is submitted.
 */
export function refundEstimate(
  sub: DriverSubscription | null | undefined,
): { daysRemaining: number; daysInMonth: number; amountEgp: number } | null {
  if (!sub?.expires_at) return null;
  const expiry = cairoDateParts(new Date(sub.expires_at));
  const today = cairoDateParts(new Date());
  const daysInMonth = new Date(Date.UTC(expiry.year, expiry.month, 0)).getUTCDate();
  const expiryUtc = Date.UTC(expiry.year, expiry.month - 1, expiry.day);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  const daysRemaining = Math.max(
    0,
    Math.min(daysInMonth, Math.round((expiryUtc - todayUtc) / 86400000) + 1),
  );
  const amountEgp =
    Math.round(((DRIVER_SUBSCRIPTION.amountEgp * daysRemaining) / daysInMonth) * 100) / 100;
  return { daysRemaining, daysInMonth, amountEgp };
}

/** Whole days left in the paid month, counting today. */
export function daysRemainingInMonth(
  sub: DriverSubscription | null | undefined,
): number | null {
  return refundEstimate(sub)?.daysRemaining ?? null;
}
