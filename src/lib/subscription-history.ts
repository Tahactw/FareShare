// Driver subscription payment history + receipts (issue #934).
//
// Pure presentation helpers over the driver's OWN driver_subscriptions
// rows. The history query selects explicit columns only: the proof
// object key, the refund InstaPay destination (a phone number) and
// the reviewer id never reach this layer, so a receipt can be copied
// or shared without leaking them. Amounts and dates are shown exactly
// as recorded — nothing is invented for legacy rows with null fields.

import type { DriverSubscription } from "@/lib/driver-subscription";

export type SubscriptionHistoryRow = Pick<
  DriverSubscription,
  | "id"
  | "amount_egp"
  | "status"
  | "rejection_reason"
  | "submitted_at"
  | "reviewed_at"
  | "starts_at"
  | "expires_at"
  | "coverage_month"
  | "created_at"
  | "cancel_requested_at"
  | "refund_amount_egp"
  | "refund_days_remaining"
  | "refund_sent_at"
  | "cancelled_at"
>;

/** Columns the history query may select — never proof/destination/reviewer. */
export const SUBSCRIPTION_HISTORY_COLUMNS =
  "id, amount_egp, status, rejection_reason, submitted_at, reviewed_at, " +
  "starts_at, expires_at, coverage_month, created_at, cancel_requested_at, " +
  "refund_amount_egp, refund_days_remaining, refund_sent_at, cancelled_at";

const cairoDate = new Intl.DateTimeFormat("ar-EG", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "Africa/Cairo",
});
const cairoMonth = new Intl.DateTimeFormat("ar-EG", {
  month: "long",
  year: "numeric",
  timeZone: "Africa/Cairo",
});
const money = new Intl.NumberFormat("ar-EG", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function historyMoney(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "مش متسجل";
  }
  return `${money.format(Number(value))} جنيه`;
}

export function historyDate(value: string | null | undefined): string {
  if (!value) return "مش متسجل";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "مش متسجل" : cairoDate.format(date);
}

/** Arabic label for the calendar month a cycle pays for. */
export function historyMonthLabel(row: SubscriptionHistoryRow): string {
  if (row.coverage_month) {
    const [year, month] = row.coverage_month.split("-").map(Number);
    if (year && month) {
      return cairoMonth.format(new Date(Date.UTC(year, month - 1, 15)));
    }
  }
  const anchor = row.starts_at ?? row.submitted_at ?? row.created_at;
  const date = anchor ? new Date(anchor) : null;
  return date && !Number.isNaN(date.getTime())
    ? cairoMonth.format(date)
    : "شهر مش متسجل";
}

/**
 * Coverage window as recorded. expires_at is the boundary instant
 * (first moment of the next Cairo month), so the last covered day is
 * the instant just before it. Legacy rows without starts/expires fall
 * back to the coverage month alone instead of inventing days.
 */
export function historyCoverageLabel(row: SubscriptionHistoryRow): string {
  if (row.starts_at && row.expires_at) {
    const end = new Date(new Date(row.expires_at).getTime() - 1);
    return `من ${historyDate(row.starts_at)} لحد ${cairoDate.format(end)}`;
  }
  if (row.coverage_month) return `شهر ${historyMonthLabel(row)}`;
  return "فترة التغطية مش متسجلة";
}

export type HistoryTone = "success" | "warning" | "danger" | "neutral";

/** Honest status label: an "active" row past its boundary reads ended. */
export function historyStatus(
  row: SubscriptionHistoryRow,
  now: Date = new Date(),
): { label: string; tone: HistoryTone } {
  switch (row.status) {
    case "awaiting_payment":
      return { label: "بانتظار الدفع", tone: "warning" };
    case "proof_submitted":
      return { label: "الإيصال قيد المراجعة", tone: "warning" };
    case "rejected":
      return { label: "الإيصال ما اتقبلش", tone: "danger" };
    case "cancel_requested":
      return { label: "الإلغاء مطلوب والاسترداد شغال", tone: "warning" };
    case "cancelled":
      return { label: "ملغي", tone: "neutral" };
    case "expired":
      return { label: "منتهي", tone: "neutral" };
    case "active": {
      if (row.starts_at && new Date(row.starts_at).getTime() > now.getTime()) {
        return { label: "مدفوع ولسه ما بدأش", tone: "success" };
      }
      if (row.expires_at && new Date(row.expires_at).getTime() <= now.getTime()) {
        return { label: "منتهي", tone: "neutral" };
      }
      return { label: "مفعّل", tone: "success" };
    }
    default:
      return { label: "حالة مش معروفة", tone: "neutral" };
  }
}

/**
 * A cycle the admin actually confirmed — only these get a receipt.
 * reviewed_at alone is not proof: refund closure also stamps it, so
 * a never-confirmed renewal proof closed by the cancel cascade and
 * then refund-closed would read as payment-confirmed. Activation is
 * the only writer that sets starts_at/expires_at (together), so a
 * confirmed cycle always carries its paid period.
 */
export function historyIsConfirmed(row: SubscriptionHistoryRow): boolean {
  return (
    row.reviewed_at !== null &&
    row.starts_at !== null &&
    row.expires_at !== null &&
    (row.status === "active" ||
      row.status === "expired" ||
      row.status === "cancel_requested" ||
      row.status === "cancelled")
  );
}

/** Short readable receipt reference from the coverage month + row id. */
export function receiptReference(row: SubscriptionHistoryRow): string {
  const monthKey = row.coverage_month
    ? row.coverage_month.slice(0, 7).replace("-", "")
    : (() => {
        const anchor = new Date(row.starts_at ?? row.created_at);
        return Number.isNaN(anchor.getTime())
          ? "000000"
          : `${anchor.getUTCFullYear()}${String(anchor.getUTCMonth() + 1).padStart(2, "0")}`;
      })();
  const tail = row.id.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
  return `FS-${monthKey}-${tail || "000000"}`;
}

/**
 * Copyable/shareable receipt text for a confirmed cycle. Recorded
 * values only; refund state mirrors the row (sent date when sent,
 * pending otherwise — the #935 refund-proof fix is out of scope here).
 */
export function receiptText(row: SubscriptionHistoryRow): string {
  const lines = [
    "إيصال اشتراك سائق — فير شير",
    `المرجع: ${receiptReference(row)}`,
    `الشهر: ${historyMonthLabel(row)}`,
    `المبلغ: ${historyMoney(row.amount_egp)}`,
    `التغطية: ${historyCoverageLabel(row)}`,
    `تاريخ تأكيد الدفع: ${historyDate(row.reviewed_at)}`,
    "من غير عمولة على الرحلات — الأجرة كاش من الركاب وكلها للسائق.",
  ];
  if (row.refund_amount_egp !== null && row.refund_amount_egp !== undefined) {
    lines.push(
      row.refund_sent_at
        ? `الاسترداد: ${historyMoney(row.refund_amount_egp)} اتبعت يوم ${historyDate(row.refund_sent_at)}`
        : `الاسترداد: ${historyMoney(row.refund_amount_egp)} لسه ما اتبعتش`,
    );
  }
  return lines.join("\n");
}

/**
 * Merge a fetched page into loaded rows: dedupe by id, newest
 * first. (created_at desc, id desc) matches the query order and
 * the loadMore keyset cursor, so the last loaded row is a
 * deterministic cursor even under equal timestamps.
 */
export function mergeHistoryRows(
  existing: SubscriptionHistoryRow[],
  page: SubscriptionHistoryRow[],
): SubscriptionHistoryRow[] {
  const byId = new Map<string, SubscriptionHistoryRow>();
  for (const row of [...page, ...existing]) {
    if (!byId.has(row.id)) byId.set(row.id, row);
  }
  return [...byId.values()].sort((a, b) => {
    const byTime = b.created_at.localeCompare(a.created_at);
    return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
  });
}
