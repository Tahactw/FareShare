// Driver trust signals for the pre-join driver card (issue #952).
//
// Honesty rule: user_profiles.rating_avg defaults to 5.00 while
// rating_count is 0, so an average without ratings is NOT a real
// rating. The RPCs already return rating_avg as NULL in that case;
// this normalizer enforces the same rule on the client so no surface
// can ever render a fake 5.0 for a new driver, whatever the payload.

export type DriverTrustInput = {
  ratingAvg?: number | string | null;
  ratingCount?: number | string | null;
  completedTrips?: number | string | null;
  studentVerified?: boolean | null;
  driverVerified?: boolean | null;
  vehicleVerified?: boolean | null;
};

export type DriverTrust = {
  /** True only when at least one real rating exists. */
  isRated: boolean;
  /** Real average (0–5), or null when there are no ratings yet. */
  ratingAvg: number | null;
  ratingCount: number;
  completedTrips: number;
  studentVerified: boolean;
  driverVerified: boolean;
  vehicleVerified: boolean;
  /** No ratings and no completed driver trips yet. */
  isNew: boolean;
};

function toCount(value: number | string | null | undefined): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

export function normalizeDriverTrust(input: DriverTrustInput): DriverTrust {
  const ratingCount = toCount(input.ratingCount);
  const completedTrips = toCount(input.completedTrips);
  const rawAvg =
    typeof input.ratingAvg === "number"
      ? input.ratingAvg
      : typeof input.ratingAvg === "string" && input.ratingAvg.trim() !== ""
        ? Number(input.ratingAvg)
        : Number.NaN;
  const isRated =
    ratingCount > 0 && Number.isFinite(rawAvg) && rawAvg > 0 && rawAvg <= 5;
  return {
    isRated,
    ratingAvg: isRated ? rawAvg : null,
    ratingCount: isRated ? ratingCount : 0,
    completedTrips,
    studentVerified: input.studentVerified === true,
    driverVerified: input.driverVerified === true,
    vehicleVerified: input.vehicleVerified === true,
    isNew: !isRated && completedTrips === 0,
  };
}
