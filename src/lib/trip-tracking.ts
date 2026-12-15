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

/** destination_point arrives as WKT `POINT(lng lat)`, GeoJSON, or {lat,lng}. */
export function parseDestinationPoint(value: unknown): LatLng | null {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.match(/POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)/i);
    if (match) {
      const lng = Number(match[1]);
      const lat = Number(match[2]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
    return null;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.coordinates) && record.coordinates.length >= 2) {
      const [lng, lat] = record.coordinates as number[];
      if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    }
    const lat = Number(record.lat ?? record.latitude);
    const lng = Number(record.lng ?? record.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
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
  return 2 * earthRadius * Math.asin(Math.sqrt(h));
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
    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${from.lng},${from.lat};${to.lng},${to.lat}` +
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
    return {
      points: coordinates.map(([lng, lat]) => ({ lat, lng })),
      distanceMeters: route.distance ?? haversineMeters(from, to),
      durationSeconds: route.duration ?? 0,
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
    return `${arabicNumber.format(Math.round(meters / 50) * 50)} متر`;
  }
  return `${arabicNumber.format(meters / 1000)} كم`;
}

export function formatEta(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes === 1) return "دقيقة";
  if (minutes === 2) return "دقيقتين";
  return `${arabicNumber.format(minutes)} دقيقة`;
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
