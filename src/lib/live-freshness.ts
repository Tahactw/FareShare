// Relative freshness for the shared trip-tracking page (issue #1253).
//
// The page polls every 15s (#939), but a successful poll only proves
// the page is fresh — not the driver's GPS. If live_updated_at stops
// moving, the pin is old and the page must say so honestly instead of
// claiming the location "is updating" next to a clock time.
//
// Pure formatting only — the 1s local tick lives in
// src/app/trips/track/page.tsx. Age is computed from the device clock
// against the stored live_updated_at instant, so a skewed device can
// shift the label; the absolute Cairo clock time stays next to it in
// the UI, and a future timestamp (skew) clamps to "just now" rather
// than a negative age.

const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
});

/**
 * Past this age the shared location is presented as stale (last known
 * position, muted treatment), not live. 2 minutes = 8 missed 15s
 * polls: far beyond GPS jitter or one dropped write, short enough
 * that a family member is not misled by a dead pin.
 */
export const LIVE_STALE_AFTER_MS = 120_000;

export type LiveFreshnessState = "fresh" | "stale" | "none";

export type LiveFreshness = {
  state: LiveFreshnessState;
  /** Milliseconds since live_updated_at (clamped at 0); null if none. */
  ageMs: number | null;
  /** Egyptian Arabic label, e.g. «آخر تحديث من ٣ دقايق»; null if none. */
  label: string | null;
};

function secondsLabel(seconds: number): string {
  if (seconds === 2) return "ثانيتين";
  if (seconds <= 10) return `${numberFormatter.format(seconds)} ثواني`;
  return `${numberFormatter.format(seconds)} ثانية`;
}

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

export function liveFreshness(
  updatedAt: string | number | null | undefined,
  nowMs: number,
): LiveFreshness {
  const updatedMs =
    typeof updatedAt === "number"
      ? updatedAt
      : updatedAt
        ? Date.parse(updatedAt)
        : Number.NaN;
  if (!Number.isFinite(updatedMs) || !Number.isFinite(nowMs)) {
    return { state: "none", ageMs: null, label: null };
  }
  const ageMs = Math.max(0, nowMs - updatedMs);
  const state: LiveFreshnessState =
    ageMs > LIVE_STALE_AFTER_MS ? "stale" : "fresh";

  const seconds = Math.floor(ageMs / 1_000);
  let label: string;
  if (seconds < 2) {
    label = "آخر تحديث دلوقتي";
  } else if (seconds < 60) {
    label = `آخر تحديث من ${secondsLabel(seconds)}`;
  } else if (seconds < 3_600) {
    label = `آخر تحديث من ${minutesLabel(Math.floor(seconds / 60))}`;
  } else {
    label = `آخر تحديث من ${hoursLabel(Math.floor(seconds / 3_600))}`;
  }
  return { state, ageMs, label };
}
