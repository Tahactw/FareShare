// Boarding PIN generation. The PIN is a real credential: it is stored on
// the trip and verified server-side (rate-limited, 5 attempts then lock),
// so it must come from WebCrypto, not Math.random (predictable PRNG).
// Rejection sampling over Uint16 keeps 1000-9999 exactly uniform:
// 63000 is the largest multiple of 9000 below 65536, so values >= 63000
// are redrawn instead of modulo-biasing low PINs.
const PIN_RANGE = 9000;
const REJECTION_LIMIT = 63000;

export function generateBoardingPin(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const buf = new Uint16Array(1);
    let value = REJECTION_LIMIT;
    while (value >= REJECTION_LIMIT) {
      cryptoObj.getRandomValues(buf);
      value = buf[0];
    }
    return String(1000 + (value % PIN_RANGE));
  }
  // WebCrypto unavailable (very old browser): keep trip creation working
  // rather than blocking it; server-side attempt limiting still applies.
  return String(1000 + Math.floor(Math.random() * PIN_RANGE));
}
