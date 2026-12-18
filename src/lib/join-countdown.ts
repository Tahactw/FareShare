// Relative join-deadline label for trip cards (issue #824).
//
// Pure formatting only — the ticking lives in
// src/components/JoinCountdown.tsx. Windows can be far out: the schema
// allows departure_window_start up to 7 days ahead and a window up to
// 24 hours long, so the label covers minutes, hours, and days.
//
// Remaining time is computed from the device clock against the stored
// departure_window_end instant. That assumes the device clock is
// roughly right; the absolute Cairo clock time stays next to the label
// so a skewed device never hides the real deadline.

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

export type JoinCountdownState = "open" | "urgent" | "closed" | "invalid";

export type JoinCountdown = {
  state: JoinCountdownState;
  /** Egyptian Arabic label, e.g. «فاضل ٧ دقايق»; null when invalid. */
  label: string | null;
  /** Milliseconds until the window ends; negative once closed. */
  remainingMs: number;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** Urgency styling threshold: the last ~5 minutes before closing. */
export const JOIN_COUNTDOWN_URGENT_MS = 5 * MINUTE_MS;

function minutesLabel(minutes: number): string {
  if (minutes === 1) return "دقيقة";
  if (minutes === 2) return "دقيقتين";
  if (minutes <= 10) return `${numberFormatter.format(minutes)} دقايق`;
  return `${numberFormatter.format(minutes)} دقيقة`;
}

function hoursLabel(hours: number): string {
  if (hours === 1) return "ساعة";
  if (hours === 2) return "ساعتين";
  if (hours <= 10) return `${numberFormatter.format(hours)} ساعات`;
  return `${numberFormatter.format(hours)} ساعة`;
}

function daysLabel(days: number): string {
  if (days === 1) return "يوم";
  if (days === 2) return "يومين";
  if (days <= 10) return `${numberFormatter.format(days)} أيام`;
  return `${numberFormatter.format(days)} يوم`;
}

export function joinCountdown(
  windowEnd: string | number | null | undefined,
  nowMs: number,
): JoinCountdown {
  const endMs =
    typeof windowEnd === "number"
      ? windowEnd
      : typeof windowEnd === "string"
        ? Date.parse(windowEnd)
        : Number.NaN;
  if (!Number.isFinite(endMs) || !Number.isFinite(nowMs)) {
    return { state: "invalid", label: null, remainingMs: Number.NaN };
  }

  const remainingMs = endMs - nowMs;
  if (remainingMs <= 0) {
    return { state: "closed", label: "قفلت", remainingMs };
  }

  const state: JoinCountdownState =
    remainingMs <= JOIN_COUNTDOWN_URGENT_MS ? "urgent" : "open";

  if (remainingMs < MINUTE_MS) {
    return { state, label: "فاضل أقل من دقيقة", remainingMs };
  }

  // Round up so the label never understates the time left to join:
  // 6m30s still reads «فاضل ٧ دقايق», and it only drops to ٦ once a
  // full minute has actually gone.
  const totalMinutes = Math.ceil(remainingMs / MINUTE_MS);
  if (totalMinutes < 60) {
    return { state, label: `فاضل ${minutesLabel(totalMinutes)}`, remainingMs };
  }

  const totalHours = Math.floor(totalMinutes / 60);
  const minuteRemainder = totalMinutes % 60;
  if (totalHours < 24) {
    const label =
      minuteRemainder === 0
        ? `فاضل ${hoursLabel(totalHours)}`
        : `فاضل ${hoursLabel(totalHours)} و${minutesLabel(minuteRemainder)}`;
    return { state, label, remainingMs };
  }

  const days = Math.floor(remainingMs / DAY_MS);
  const hourRemainder = Math.floor((remainingMs % DAY_MS) / HOUR_MS);
  const label =
    hourRemainder === 0
      ? `فاضل ${daysLabel(days)}`
      : `فاضل ${daysLabel(days)} و${hoursLabel(hourRemainder)}`;
  return { state, label, remainingMs };
}

/**
 * Milliseconds until the label for this deadline can next change (the
 * next whole-minute boundary of remaining time, or the deadline
 * itself), capped at 30s so a sleeping/skewed tab still refreshes
 * promptly. Returns null once closed/invalid — nothing left to tick.
 */
export function joinCountdownNextChangeMs(
  windowEnd: string | number | null | undefined,
  nowMs: number,
): number | null {
  const { state, remainingMs } = joinCountdown(windowEnd, nowMs);
  if (state === "closed" || state === "invalid") return null;
  const untilMinuteBoundary = remainingMs % MINUTE_MS;
  // At an exact minute boundary the label changes immediately after;
  // wait for the following boundary (or the deadline) instead of
  // spinning on a 0ms timer.
  const untilChange =
    untilMinuteBoundary === 0
      ? Math.min(remainingMs, MINUTE_MS)
      : untilMinuteBoundary;
  return Math.min(untilChange, 30_000);
}
