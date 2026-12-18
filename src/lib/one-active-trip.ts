// Issue #954: one active trip per user. The database enforces it in
// reserve_trip_seat (migration 20261218020000) and raises
// 'already_active_trip:<trip_id>'; these helpers let the UI turn that
// into a clear Egyptian Arabic message plus a one-tap atomic switch
// (p_replace_trip_id) instead of a raw error.
const UUID_RE =
  /already_active_trip:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

export function parseAlreadyActiveTripId(message: string): string | null {
  const match = UUID_RE.exec(message);
  return match ? match[1] : null;
}

// "Live" mirrors guard_one_active_trip / reserve_trip_seat exactly:
// boarding/in_progress always block; matching/locked only while the
// departure window is still open.
export function isLiveTripForOneActive(
  status: string,
  departureWindowEndMs: number,
  nowMs: number,
): boolean {
  if (status === "boarding" || status === "in_progress") return true;
  if (status === "matching" || status === "locked") {
    return Number.isFinite(departureWindowEndMs) && departureWindowEndMs > nowMs;
  }
  return false;
}
