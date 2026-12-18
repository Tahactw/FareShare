// Issue #955: effective intent expiry = earlier of expires_at and
// departure_window_end; <= now is expired. Mirrors
// expire_my_searching_intent / find_matching_trips / reserve_trip_seat
// (migration 20261218030000) and restore_intent_after_leave.
export function intentEffectiveExpiryMs(input: {
  expiresAt: string | null | undefined;
  departureWindowEnd: string | null | undefined;
}): number {
  const times = [input.expiresAt, input.departureWindowEnd]
    .filter((v): v is string => Boolean(v))
    .map((v) => new Date(v).getTime())
    .filter((t) => Number.isFinite(t));
  return times.length ? Math.min(...times) : Number.NaN;
}

export function isIntentExpired(
  input: {
    expiresAt: string | null | undefined;
    departureWindowEnd: string | null | undefined;
  },
  nowMs: number,
): boolean {
  const expiry = intentEffectiveExpiryMs(input);
  return Number.isFinite(expiry) && expiry <= nowMs;
}
