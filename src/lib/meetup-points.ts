// Meetup-point coordinates (issue #822).
//
// Why a client-side table keyed by the existing point NAME: the DB rows
// (campus_meetup_points, seeded in migrations/20261209163000 +
// 20261210135000) all share one placeholder `location` — the seeded
// campus centre 30.1296, 31.3339 — which is ~10 km from the real
// campus (3 Cairo–Belbeis Desert Road, El Salam; published campus
// coordinates 30.1536, 31.4316). The Arabic-points migration says so
// itself: «these are named gathering spots inside the university, not
// map pins». Using that column would send students (and the driver
// live-tracking meetup target) to the wrong side of Cairo, so this
// table is the single source of truth for meetup coordinates until the
// DB rows are corrected by a migration (reported to Dash in #822's PR).
//
// Accuracy, honestly: هندسة and صيدلة use their published faculty
// place pins. No public source gives distinct pins for بوابة 1 /
// بوابة 3 / الكافتيريا / بزنس / علاج, so those use a campus-area
// approximation instead of invented precision — the UI labels every
// distance «تقريبًا». Refine a point here (one line) when its exact
// pin is confirmed on campus; nothing else needs to change.
//
// Privacy: a student's own location is only ever compared against
// these coordinates on their device. Nothing in this module sends
// anything anywhere; the directions link carries ONLY the meetup
// point's coordinates. This is not live tracking and shares no
// student's location with anyone.

export interface MeetupCoordinates {
  lat: number;
  lng: number;
}

/** Campus-area approximation (midpoint of the published campus pins). */
const CAMPUS_APPROX: MeetupCoordinates = { lat: 30.1533, lng: 31.431 };

/**
 * Every selectable meetup point (the active campus_meetup_points names
 * from migration 20261210135000), keyed by name. Unknown/legacy names
 * return null so the UI degrades to today's name-only card.
 */
export const MEETUP_POINT_COORDINATES: Readonly<
  Record<string, MeetupCoordinates>
> = {
  "الكافتيريا": CAMPUS_APPROX,
  "بوابة 3": CAMPUS_APPROX,
  "بوابة 1": CAMPUS_APPROX,
  // Faculty of Engineering place pin: 30.153152, 31.43262.
  "هندسة": { lat: 30.1532, lng: 31.4326 },
  // Faculty of Pharmacy place pin: 30.153587, 31.431523.
  "صيدلة": { lat: 30.1536, lng: 31.4315 },
  "بزنس": CAMPUS_APPROX,
  "علاج": CAMPUS_APPROX,
};

/**
 * DB names carry Latin digits («بوابة 3») but display code renders
 * Arabic-Indic («بوابة ٣») and a future seed could use either, so
 * normalise digits, tatweel/diacritics and whitespace before lookup.
 */
function normalizeMeetupName(name: string): string {
  return name
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function meetupCoordinatesForName(
  name: string | null | undefined,
): MeetupCoordinates | null {
  if (!name) return null;
  return MEETUP_POINT_COORDINATES[normalizeMeetupName(name)] ?? null;
}

/**
 * External directions link for the meetup point only: Apple Maps on
 * iOS, Google Maps elsewhere (Android/desktop). Walking mode, since
 * the student is heading to a campus gathering spot.
 */
export function meetupDirectionsUrl(
  point: MeetupCoordinates,
  userAgent: string,
): string {
  const destination = `${point.lat},${point.lng}`;
  if (/iPad|iPhone|iPod/i.test(userAgent)) {
    return `https://maps.apple.com/?daddr=${destination}&dirflg=w`;
  }
  return (
    `https://www.google.com/maps/dir/?api=1` +
    `&destination=${destination}&travelmode=walking`
  );
}

function haversineMeters(
  a: MeetupCoordinates,
  b: MeetupCoordinates,
): number {
  const earthRadius = 6371000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * earthRadius * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

const arabicNumber = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 1,
});

function formatWalkingMinutes(minutes: number): string {
  if (minutes === 1) return "دقيقة";
  if (minutes === 2) return "دقيقتين";
  return `${arabicNumber.format(minutes)} ${minutes <= 10 ? "دقايق" : "دقيقة"}`;
}

/**
 * Honest approximate walking label from the student's current
 * position (on-device only) to the meetup point. Straight-line
 * distance is inflated by a modest route factor and rounded coarsely
 * — no fake precision. Returns null for unusable input so the UI
 * simply shows nothing.
 */
export function walkingDistanceLabel(
  from: MeetupCoordinates | null | undefined,
  to: MeetupCoordinates | null | undefined,
): string | null {
  if (!from || !to) return null;
  if (
    !Number.isFinite(from.lat) ||
    !Number.isFinite(from.lng) ||
    Math.abs(from.lat) > 90 ||
    Math.abs(from.lng) > 180
  ) {
    return null;
  }
  const straightMeters = haversineMeters(from, to);
  if (!Number.isFinite(straightMeters)) return null;
  if (straightMeters < 75) {
    return "إنت قريب جدًا من نقطة التجمع تقريبًا";
  }
  // Campus paths are rarely the straight line; 1.25x at a normal
  // walking pace (~80 m/min) keeps the estimate honest-ish.
  const walkingMeters = straightMeters * 1.25;
  const minutes = Math.max(1, Math.round(walkingMeters / 80));
  const distance =
    walkingMeters < 950
      ? `${arabicNumber.format(Math.round(walkingMeters / 50) * 50)} متر`
      : `${arabicNumber.format(walkingMeters / 1000)} كم`;
  return `تقريبًا ${distance} منك • حوالي ${formatWalkingMinutes(minutes)} مشي`;
}
