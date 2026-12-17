// Live trip tracking (Taha, 2026-12-15: «حاجة كبيرة جدًا وهنشتغل عليها
// كتير وهو التراكينج... زي أوبر», scope: «التراكينج ده بس لو هو راكب مع
// سواق» — driver_carpool trips ONLY, never student ride-splits).
//
// Privacy: one ephemeral latest-position row per trip in
// trip_live_positions (RLS: driver writes, trip members read, no anon,
// no history). This module holds the shared types + geo/route helpers;
// the UI lives in src/components/TripLiveTracking.tsx.

export type TrackingState = "en_route" | "at_meetup" | "started" | "arrived";

export interface LivePosition {
  trip_id: string;
  user_id: string;
  lat: number;
  lng: number;
  heading: number | null;
  speed_mps: number | null;
  accuracy_m: number | null;
  state: TrackingState;
  updated_at: string;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export const TRACKING_STATE_LABELS: Record<TrackingState, string> = {
  en_route: "السواق في الطريق ليكم",
  at_meetup: "السواق وصل نقطة التجمع",
  started: "المشوار بدأ — في الطريق",
  arrived: "وصلتوا بالسلامة",
};

// Number("") and Number(true) coerce to 0/1, so a blank or boolean
// coordinate used to parse as a real point (0,0 is in the Gulf of
// Guinea, not Egypt) and out-of-range values passed unchecked. Accept
// only finite numbers (or non-empty numeric strings) inside the valid
// latitude/longitude ranges.
function toCoordinate(value: unknown, min: number, max: number): number | null {
  const num =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  return Number.isFinite(num) && num >= min && num <= max ? num : null;
}

function toLatLng(lat: unknown, lng: unknown): LatLng | null {
  const validLat = toCoordinate(lat, -90, 90);
  const validLng = toCoordinate(lng, -180, 180);
  return validLat !== null && validLng !== null
    ? { lat: validLat, lng: validLng }
    : null;
}

/** destination_point arrives as WKT `POINT(lng lat)`, GeoJSON, or {lat,lng}. */
export function parseDestinationPoint(value: unknown): LatLng | null {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
    if (match) return toLatLng(match[2], match[1]);
    return null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.coordinates) && record.coordinates.length >= 2) {
      const [lng, lat] = record.coordinates as unknown[];
      const parsed = toLatLng(lat, lng);
      if (parsed) return parsed;
    }
    return toLatLng(
      record.lat ?? record.latitude,
      record.lng ?? record.longitude,
    );
  }
  return null;
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const earthRadius = 6371000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  // Clamp: floating-point rounding can push h just past 1 for
  // near-antipodal points, and asin(sqrt(h > 1)) is NaN.
  return 2 * earthRadius * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

export interface RouteEstimate {
  /** Polyline points driver -> destination (road route or straight line). */
  points: LatLng[];
  distanceMeters: number;
  durationSeconds: number;
  /** True when OSRM was unreachable and this is a straight-line estimate. */
  approximate: boolean;
}

/**
 * Free routing via the public OSRM demo server (no key, no billing).
 * Falls back to a straight line + city-speed ETA when offline/blocked —
 * the UI labels that case «تقريبي» instead of pretending precision.
 */
export async function fetchRoute(
  from: LatLng,
  to: LatLng,
): Promise<RouteEstimate> {
  const fallback = (): RouteEstimate => {
    const straight = haversineMeters(from, to);
    // Road distance in Cairo is rarely the straight line; 1.35x + 25 km/h
    // average keeps the estimate honest-ish, and it is labelled approximate.
    const distanceMeters = straight * 1.35;
    return {
      points: [from, to],
      distanceMeters,
      durationSeconds: distanceMeters / (25000 / 3600),
      approximate: true,
    };
  };
  try {
    // Privacy (tracking-privacy audit 2026-12-17): never send the
    // driver's exact live position to the third-party OSRM demo
    // server. Round both endpoints to 3 decimals (~111 m) for the
    // request only — the caller already refetches only after 300 m
    // of movement, so route/ETA quality is unaffected, and the exact
    // coordinates stay inside FareShare (RLS-scoped table + members'
    // browsers). The local fallback below keeps exact points.
    const round3 = (value: number) => Math.round(value * 1000) / 1000;
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${round3(from.lng)},${round3(from.lat)};${round3(to.lng)},${round3(to.lat)}` +
      `?overview=full&geometries=geojson`;
    const response = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!response.ok) return fallback();
    const data = (await response.json()) as {
      routes?: Array<{
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: Array<[number, number]> };
      }>;
    };
    const route = data.routes?.[0];
    const coordinates = route?.geometry?.coordinates;
    if (!route || !coordinates?.length) return fallback();
    // A malformed OSRM/proxy payload must not render as a precise route:
    // unchecked coordinates or NaN/negative distance/duration would draw
    // a broken polyline with a NaN ETA labelled non-approximate. Validate
    // every point and both numbers, else use the labelled fallback.
    const points = coordinates.map(([lng, lat]) => toLatLng(lat, lng));
    if (points.length < 2 || points.some((point) => point === null)) {
      return fallback();
    }
    if (
      !Number.isFinite(route.distance) ||
      (route.distance as number) < 0 ||
      !Number.isFinite(route.duration) ||
      (route.duration as number) < 0
    ) {
      return fallback();
    }
    return {
      points: points as LatLng[],
      distanceMeters: route.distance as number,
      durationSeconds: route.duration as number,
      approximate: false,
    };
  } catch {
    return fallback();
  }
}

const arabicNumber = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 1,
});

export function formatDistance(meters: number): string {
  if (meters < 950) {
    return `${arabicNumber.format(Math.max(50, Math.round(meters / 50) * 50))} متر`;
  }
  return `${arabicNumber.format(meters / 1000)} كم`;
}

export function formatEta(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes === 1) return "دقيقة";
  if (minutes === 2) return "دقيقتين";
  return `${arabicNumber.format(minutes)} ${minutes <= 10 ? "دقايق" : "دقيقة"}`;
}

export function formatAge(ageMs: number): string {
  const seconds = Math.floor(ageMs / 1000);
  if (seconds < 10) return "دلوقتي";
  if (seconds < 60) return `من ${arabicNumber.format(seconds)} ثانية`;
  const minutes = Math.floor(seconds / 60);
  if (minutes === 1) return "من دقيقة";
  if (minutes === 2) return "من دقيقتين";
  return `من ${arabicNumber.format(minutes)} دقايق`;
}
