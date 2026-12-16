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
