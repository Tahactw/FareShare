import { createClient } from "@aws-amplifygen3/backend-client-js";
import type { PostgrestClient } from "@aws-amplifygen3/postgrest-js";

const BACKEND_URL = process.env.NEXT_PUBLIC_AMPLIFY_BACKEND_URL?.trim();
const PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_AMPLIFY_BACKEND_PUBLISHABLE_KEY?.trim();

type BackendClient = ReturnType<typeof createClient>;

let backendClient: BackendClient | null = null;
let initializationFailed = false;

export type Gender = "male" | "female" | "unspecified";

export interface Campus {
  id: string;
  name: string;
  slug?: string;
  is_active: boolean;
}

export interface CampusMeetupPoint {
  id: string;
  campus_id: string;
  name: string;
  landmark_hint: string;
  is_active?: boolean;
}
export type MeetupPoint = CampusMeetupPoint;

export interface UserProfile {
  user_id: string;
  campus_id: string;
  full_name: string;
  university_email: string | null;
  phone_e164: string;
  phone_verified?: boolean;
  faculty: string;
  graduation_year: number | null;
  gender: Gender;
  role_flags: string[];
  student_status: string;
  driver_status: string;
  instapay_handle: string | null;
  wallet_phone: string | null;
  rating_avg: number;
  rating_count: number;
  no_show_count?: number;
  restricted_until?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface Trip {
  id: string;
  campus_id: string;
  creator_id: string;
  trip_mode: "driver_carpool" | "rider_split";
  vehicle_id: string | null;
  meetup_point_id: string;
  destination_label: string;
  destination_point?: unknown;
  route_polyline?: unknown;
  estimated_distance_km?: number | null;
  departure_window_start: string;
  departure_window_end: string;
  max_wait_minutes: number;
  total_seats: number;
  seats_available: number;
  gender_policy: string;
  price_per_seat_egp: number | null;
  estimated_total_fare_egp: number | null;
  actual_total_fare_egp: number | null;
  status: string;
  boarding_pin: string;
  share_token: string;
  created_at?: string;
  updated_at?: string;
}

export interface CommuteIntent {
  id: string;
  user_id: string;
  campus_id: string;
  preferred_mode: string;
  destination_label: string;
  destination_point?: unknown;
  departure_window_start: string;
  departure_window_end: string;
  max_wait_minutes: number;
  seats_needed: number;
  gender_policy: string;
  status: string;
  expires_at: string;
  created_at?: string;
}

export interface TripParticipant {
  id: string;
  trip_id: string;
  user_id: string;
  intent_id?: string | null;
  role: string;
  seats_reserved: number;
  dropoff_label?: string | null;
  status: string;
  arrived_at?: string | null;
  boarded_at?: string | null;
}

export interface TripMessage {
  id: string;
  trip_id: string;
  sender_id: string;
  message_type: string;
  body: string;
  created_at: string;
}

export interface Settlement {
  id: string;
  trip_id: string;
  payer_id: string;
  payee_id: string;
  gross_amount_egp: number;
  platform_fee_egp: number;
  net_payee_amount_egp: number;
  calculation_breakdown?: unknown;
  payment_method: string;
  payer_marked_paid_at: string | null;
  payee_confirmed_at: string | null;
  status: string;
  created_at?: string;
}

// Platform commission (Taha, 2026-12-09): the app earns a percentage of
// what the driver receives. Recorded on every settlement; because payments
// are manual (cash / InstaPay between students), the fee is settled with
// the driver outside the app for now.
export const PLATFORM_FEE_RATE = 0.1;

export function platformFeeFor(gross: number): number {
  return Math.round(gross * PLATFORM_FEE_RATE * 100) / 100;
}

export interface Vehicle {
  id: string;
  driver_id: string;
  make: string;
  model: string;
  model_year: number;
  color: string;
  plate_number: string;
  max_passenger_seats: number;
  has_ac: boolean;
  photo_s3_key?: string | null;
  verification_status: string;
  is_default: boolean;
  created_at?: string;
}

export interface VerificationSubmission {
  id: string;
  user_id: string;
  submission_type: string;
  s3_object_key: string;
  extracted_metadata?: unknown;
  status: string;
  reviewed_by?: string | null;
  rejection_reason?: string | null;
  expires_at?: string | null;
  created_at: string;
  reviewed_at?: string | null;
}

export function isBackendConfigured(): boolean {
  return Boolean(BACKEND_URL && PUBLISHABLE_KEY);
}

function getBackendClient(): BackendClient | null {
  if (!BACKEND_URL || !PUBLISHABLE_KEY || initializationFailed) {
    return null;
  }

  if (backendClient) {
    return backendClient;
  }

  try {
    // Round 13: keep the session in a first-party cookie on the app's host
    // (instead of localStorage) so the Next.js route handlers can validate it
    // server-side via createServerAuth (@aws-amplifygen3/auth-js/server).
    // One-time effect: sessions stored in localStorage are not picked up, so
    // signed-in users sign in once again after this deploy.
    backendClient = createClient(BACKEND_URL, PUBLISHABLE_KEY, {
      auth: { sessionStore: "cookie" },
    });
    return backendClient;
  } catch {
    initializationFailed = true;
    return null;
  }
}

export function getDb(): PostgrestClient | null {
  const client = getBackendClient();

  if (!client) {
    return null;
  }

  const candidate = client as unknown as {
    db?: PostgrestClient;
    postgrest?: PostgrestClient;
    rest?: PostgrestClient;
  };

  const db = candidate.postgrest ?? candidate.db ?? candidate.rest;

  if (db) {
    return db;
  }

  if (
    typeof (client as unknown as { from?: unknown }).from === "function"
  ) {
    return client as unknown as PostgrestClient;
  }

  return null;
}

export interface AuthClientShape {
  signIn: { email: (args: { email: string; password: string }) => Promise<{ data: unknown; error: { message?: string } | null }> };
  signUp: { email: (args: { email: string; password: string; name: string }) => Promise<{ data: unknown; error: { message?: string } | null }> };
  signOut: () => Promise<unknown>;
  getSession: () => Promise<{ data: { session?: { user?: { id?: string } } } | null }>;
}

// IMPORTANT: use the BackendClient's built-in auth, NOT the standalone
// @aws-amplifygen3/auth-js createAuthClient. Only createClient(url, key)
// attaches the branch publishable key to auth requests; the standalone
// client sends no apikey and the gateway rejects sign-in/sign-up with
// "No apikey was sent" (bug found by Taha on his phone, 2026-12-09).
export function getAuth(): AuthClientShape | null {
  const client = getBackendClient() as unknown as {
    auth?: AuthClientShape;
  } | null;
  return client?.auth ?? null;
}

export type SessionUser = {
  id: string;
  email?: string | null;
  name?: string | null;
};

/**
 * Round 16: the auth SDK's getSession() returns the user at
 * `data.session.user` — NOT `data.user` (that shape belongs to the sign-in
 * response; the SDK docs warn a `data.user` guard "treats every user here
 * as signed out"). Several pages read `data.user` and therefore always saw
 * a signed-out user: /commute/new bounced every submit to /auth, the lobby
 * never knew who was chatting, etc. (proven live with the SDK, R16).
 * This helper is the single place that reads the session user; it also
 * accepts the `data.user` shape so callers stay robust either way.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const auth = getAuth();
    const result = (await auth?.getSession()) as unknown as {
      data?: {
        session?: {
          user?: { id?: string; email?: string | null; name?: string | null } | null;
        } | null;
        user?: { id?: string; email?: string | null; name?: string | null } | null;
      } | null;
    } | null;
    const user =
      result?.data?.session?.user ?? result?.data?.user ?? null;
    if (!user?.id) return null;
    return { id: user.id, email: user.email ?? null, name: user.name ?? null };
  } catch {
    return null;
  }
}

/**
 * Round 17: single place that resolves "who is signed in right now".
 * The live session is the source of truth; localStorage is only a fallback
 * (it goes stale on account switch / cleared storage, and since R13 the
 * session lives in a first-party cookie, so a signed-in user can have an
 * empty or wrong fareshare_user_id). When the session yields an id, sync
 * localStorage so the older fallback reads stay consistent.
 */
/**
 * Session-strict user id: returns the LIVE session's user id or null.
 * NO localStorage fallback — a stale stored id must never resurrect a
 * signed-out (or session-expired) user in role/shell UI (Taha's report,
 * 2026-12-10: driver BottomNav «أرباحي» rendered for a signed-out visitor
 * on /auth because resolveSignedInUserId fell back to the stored id).
 * Role UI re-checks on focus + shortly after mount, so the post-login
 * cookie-settling race is still covered.
 */
export async function getLiveSessionUserId(): Promise<string | null> {
  const sessionUser = await getSessionUser();
  return sessionUser?.id ?? null;
}

export async function resolveSignedInUserId(): Promise<string | null> {
  try {
    const sessionUser = await getSessionUser();
    if (sessionUser?.id) {
      try {
        if (typeof window !== "undefined") {
          window.localStorage.setItem("fareshare_user_id", sessionUser.id);
        }
      } catch {
        // Storage can be unavailable; the session id itself is enough.
      }
      return sessionUser.id;
    }
  } catch {
    // Fall through to the stored id.
  }
  try {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem("fareshare_user_id") ?? null;
    }
  } catch {
    return null;
  }
  return null;
}
