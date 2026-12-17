// Arabic keyboards type Arabic-Indic digits (٠١٢٣…) and some type
// Eastern Arabic digits (۰۱۲۳…). Values that must be ASCII digits —
// phone numbers, InstaPay destinations, PINs — have to normalize them
// before validation/storage, or a correct number is falsely rejected
// (profile phone) or stored in a form InstaPay cannot use (refund
// destination). Letters and symbols pass through untouched, so an
// InstaPay handle like name@instapay is unaffected. The Arabic decimal
// separator ٫ (U+066B) maps to "." so a price typed ٤٠٫٥ parses as
// 40.5 instead of NaN; every replacement is one char for one char, so
// normalizing onChange never moves the caret.
export function normalizeDigits(value: string): string {
  return value
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, ".");
}

// Seat price entry (commute/new driver publish + matches driver offer).
// Number() alone accepts forms the decimal keyboard never intends —
// "40.555", "1e3", "0x10", "+40", ".5" — and trips.price_per_seat_egp is
// NUMERIC(8,2), so Postgres silently rounds on insert: 40.555 stores as
// 40.56 (not the fare the driver typed or the preview total showed) and
// 0.001 stores as 0.00, publishing a free trip past the price>0 check.
// Cash fares resolve to the piaster, so accept only digits with at most
// two decimal places; range (>0, <=5000) stays with the callers so their
// existing Arabic errors keep distinguishing the two cases.
export function parseSeatPrice(value: string): number | null {
  const normalized = normalizeDigits(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  return Number(normalized);
}

// Seat-price range both driver publish paths enforce at submit
// (commute/new + matches offer); the preview helper below shares it
// so the two can never drift apart.
export const SEAT_PRICE_MAX_EGP = 5000;

/**
 * Fare-preview total («لو الكراسي اتملت، هتاخد X كاش») for the driver
 * publish forms, or null when submit would reject the same inputs.
 * The previews used to check only Number.isFinite(seats) /
 * parseSeatPrice(price) !== null, so cleared seats previewed «٠ ج»
 * (Number("") is 0), 99 seats or a 99999 EGP price previewed a huge
 * total, and negative/fractional seats previewed impossible totals —
 * all values submit then rejects. `seats` is the raw matches input
 * or the commute/new stepper number; `maxSeats` is the verified
 * car's passenger cap (null/undefined when unknown — no total).
 */
export function previewFareTotal(
  seats: string | number,
  priceValue: string,
  maxSeats: number | null | undefined,
): number | null {
  const seatCount =
    typeof seats === "number" ? seats : Number(normalizeDigits(seats));
  if (
    typeof maxSeats !== "number" ||
    !Number.isInteger(maxSeats) ||
    maxSeats < 1 ||
    !Number.isInteger(seatCount) ||
    seatCount < 1 ||
    seatCount > maxSeats
  ) {
    return null;
  }
  const price = parseSeatPrice(priceValue);
  if (price === null || price <= 0 || price > SEAT_PRICE_MAX_EGP) {
    return null;
  }
  return seatCount * price;
}

/**
 * Canonical pro-rata refund destination, or null when the typed value
 * is neither an Egyptian mobile nor a plausible InstaPay handle
 * (issue #841). The admin copies the stored value verbatim into
 * InstaPay, so a typo here sends the refund to a stranger: accept
 * only shapes that can actually receive it.
 *
 * - Mobile: Arabic-Indic/Eastern digits normalize first; spaces,
 *   hyphens and parens are ignored (profile-phone pattern). Local
 *   form is 01[0125] + 8 digits (010/011/012/015 are the Egyptian
 *   mobile prefixes); the +20 form canonicalizes to the local 01…
 *   form so the stored value is exactly what the confirmation step
 *   showed and what InstaPay expects.
 * - Handle: name@instapay only. A bare username is ambiguous (the
 *   admin cannot tell which IPA suffix was meant), so it is rejected
 *   rather than stored; the handle is stored exactly as typed.
 * Anything else — short, garbage, landline, foreign number — is null
 * and must be rejected inline before any write.
 */
export function normalizeRefundDestination(value: string): string | null {
  const normalized = normalizeDigits(value).trim();
  const compact = normalized.replace(/[\s()-]/g, "");
  if (/^01[0125]\d{8}$/.test(compact)) return compact;
  const international = compact.match(/^\+20(1[0125]\d{8})$/);
  if (international) return `0${international[1]}`;
  if (
    /^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.(?=[A-Za-z0-9])){1,62}[A-Za-z0-9]@instapay$/i.test(
      normalized,
    )
  ) {
    return normalized;
  }
  return null;
}
