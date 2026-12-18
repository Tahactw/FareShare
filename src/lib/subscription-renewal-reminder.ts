// Subscription renewal reminders (issue #937).
//
// Pure client mirror of the database rule in
// migrations/20261218070000_subscription_renewal_reminders.sql: the
// DB job is the sender (in-app inbox + push, deduped per threshold
// per paid cycle); this module only decides what the subscription
// card shows ("expiring soon") so the card and the reminder can
// never disagree about who is due a nudge.
//
// Thresholds (Cairo calendar days left in the paid month, counting
// today): renewal window opens at 10, a second reminder at 3, and
// a last one on the final paid day. The DB sends only the most
// urgent due threshold per run, so a driver first seen inside the
// window gets one reminder, not a burst.

import type { DriverSubscription } from "./driver-subscription";

export type RenewalReminderEvent =
  | "renewal_window_open"
  | "three_days_left"
  | "expiry_day";

export interface RenewalReminderDue {
  event: RenewalReminderEvent;
  /** Cairo calendar days left in the paid month, counting today. */
  daysRemaining: number;
  subscriptionId: string;
}

/** Cairo calendar date parts for a timestamp. */
function cairoDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
} {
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
 * Whole Cairo calendar days from `now` through the last paid day,
 * counting today. Null when the row has no expiry instant. A row
 * expiring at 23:59:59 Cairo on the month's last day returns 1 on
 * that day and 0 (or less) after it.
 */
export function cairoDaysRemaining(
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): number | null {
  if (!expiresAt) return null;
  const expiry = cairoDateParts(new Date(expiresAt));
  const today = cairoDateParts(now);
  const expiryUtc = Date.UTC(expiry.year, expiry.month - 1, expiry.day);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  return Math.round((expiryUtc - todayUtc) / 86400000) + 1;
}

/** True when a once-active row's paid month has ended. */
export function subscriptionHasExpired(
  sub: DriverSubscription | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!sub) return false;
  if (sub.status === "expired") return true;
  return (
    sub.status === "active" &&
    sub.expires_at !== null &&
    new Date(sub.expires_at).getTime() <= now.getTime()
  );
}

/**
 * The reminder (if any) due for this driver's rows right now.
 * Null when: no covering paid month, the window has not opened,
 * next month is already paid or its proof is under review (already
 * renewed), or a cancellation/refund is in flight.
 */
export function renewalReminderDue(
  rows: DriverSubscription[],
  now: Date = new Date(),
): RenewalReminderDue | null {
  const covering = rows.find(
    (row) =>
      row.status === "active" &&
      row.expires_at !== null &&
      (row.starts_at === null ||
        new Date(row.starts_at).getTime() <= now.getTime()) &&
      new Date(row.expires_at).getTime() > now.getTime(),
  );
  if (!covering) return null;

  if (rows.some((row) => row.status === "cancel_requested")) return null;

  const renewed = rows.some((row) => {
    if (row.id === covering.id) return false;
    if (row.status !== "active" && row.status !== "proof_submitted") {
      return false;
    }
    if (covering.coverage_month && row.coverage_month) {
      return row.coverage_month > covering.coverage_month;
    }
    // Legacy rows without coverage_month: a later expiry is the
    // next cycle.
    return (
      row.expires_at !== null &&
      covering.expires_at !== null &&
      new Date(row.expires_at).getTime() >
        new Date(covering.expires_at).getTime()
    );
  });
  if (renewed) return null;

  const daysRemaining = cairoDaysRemaining(covering.expires_at, now);
  if (daysRemaining === null || daysRemaining < 1 || daysRemaining > 10) {
    return null;
  }
  const event: RenewalReminderEvent =
    daysRemaining <= 1
      ? "expiry_day"
      : daysRemaining <= 3
        ? "three_days_left"
        : "renewal_window_open";
  return { event, daysRemaining, subscriptionId: covering.id };
}
