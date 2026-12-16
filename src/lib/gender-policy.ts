// Gender-policy admission for trip discovery surfaces.
//
// trips.gender_policy is 'any' | 'female_only' | 'male_only' (DB
// CHECK, NOT NULL) and reserve_trip_seat rejects a join when a
// restricted policy does not match the caller's profile gender —
// IS DISTINCT FROM, so a null/unknown caller gender is rejected
// from both restricted policies. find_matching_trips already
// excludes incompatible trips server-side; the home sonar fetches
// trips directly, so it applies the same predicate client-side.
//
// Null/undefined policy (no restriction recorded) admits everyone,
// mirroring the server, which only blocks the two named policies.
// An unknown non-empty policy string fails closed: if a new
// restricted policy ever ships server-side first, an old client
// hiding those trips beats showing dead-end bubbles whose join
// always fails.
export function tripAdmitsGender(
  genderPolicy: string | null | undefined,
  gender: string | null | undefined,
): boolean {
  if (!genderPolicy || genderPolicy === "any") return true;
  if (genderPolicy === "female_only") return gender === "female";
  if (genderPolicy === "male_only") return gender === "male";
  return false;
}
