// Issue #957: smart waitlist. Server holds an offered seat for 90s
// (migration 20261218050000); these helpers render the countdown and
// waiting state honestly.
export const WAITLIST_HOLD_SECONDS = 90;

export function offerSecondsLeft(
  offerExpiresAt: string | null | undefined,
  nowMs: number,
): number {
  if (!offerExpiresAt) return 0;
  const expiry = new Date(offerExpiresAt).getTime();
  if (!Number.isFinite(expiry)) return 0;
  return Math.max(0, Math.ceil((expiry - nowMs) / 1000));
}

export function waitlistStateLabel(status: string): string {
  switch (status) {
    case "waiting":
      return "إنت في قائمة الانتظار — لو فضي مكان هنبلّغك على طول";
    case "offered":
      return "فضي مكان ومحجوز ليك دلوقتي";
    case "accepted":
      return "حجزك تم";
    case "expired":
      return "الانتظار خلص";
    case "cancelled":
      return "لغيت الانتظار";
    default:
      return "";
  }
}
