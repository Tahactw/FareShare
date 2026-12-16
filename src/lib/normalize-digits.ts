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
