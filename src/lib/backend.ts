import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

let supabaseClient: SupabaseClient | null = null;
let initializationFailed = false;

export type Gender = "male" | "female" | "unspecified";

// boarding_pin/share_token are not readable columns (security audit
// 2026-12-11): select trips with this explicit list, never "*".
export const TRIP_PUBLIC_COLUMNS =
  "id,campus_id,creator_id,trip_mode,vehicle_id,meetup_point_id,destination_label,destination_point,route_polyline,estimated_distance_km,departure_window_start,departure_window_end,max_wait_minutes,total_seats,seats_available,gender_policy,price_per_seat_egp,estimated_total_fare_egp,actual_total_fare_egp,status,created_at,updated_at";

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
  location?: unknown;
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
  boarding_pin?: string | null;
  share_token?: string | null;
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

// NO commission (Taha, 2026-12-15: «ما فيش نسبة، هي اشتراك في أول
// الشهر بس»): FareShare earns only from the driver's monthly
// subscription. The driver keeps 100% of the fare and collects it in
// cash from riders on drop-off. Rate stays 0 so settlement records
// written from here on carry platform_fee_egp = 0 and net = gross;
// historical rows keep their recorded values untouched.
export const PLATFORM_FEE_RATE = 0;

export function platformFeeFor(gross: number): number {
  // Integer piasters first: gross*0.1*100 misrounds e.g. 10.05 -> 1.00 not 1.01.
  return Math.round(Math.round(gross * 100) * PLATFORM_FEE_RATE) / 100;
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
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

// Taha (2026-12-11): Google sign-in is for the university account ONLY.
// Google's `hd` parameter is only an account-picker hint, so every session
// is checked again after OAuth returns (callback + onboarding + DB guard).
export const UNIVERSITY_EMAIL_DOMAIN = "hu.edu.eg";

export function isUniversityEmail(email: string | null | undefined): boolean {
  // Exact match, mirroring public.is_university_email() in the database
  // (#948): exactly one "@", non-empty local part, no whitespace anywhere,
  // domain literally hu.edu.eg. A plain endsWith("@hu.edu.eg") also
  // accepted "a@b@hu.edu.eg".
  const normalized = email?.trim().toLowerCase();
  if (!normalized || /\s/.test(normalized)) return false;
  const parts = normalized.split("@");
  return (
    parts.length === 2 &&
    parts[0].length > 0 &&
    parts[1] === UNIVERSITY_EMAIL_DOMAIN
  );
}

// Taha (2026-12-11): university Google accounts have no photo, and the
// profile photo is the student's free choice — we only take name + email
// from Google, never a photo.
export type GoogleProfileInfo = {
  fullName: string | null;
  emailVerified: boolean;
  // Taha (2026-12-11 10:34): a Google sign-in with an @hu.edu.eg account
  // proves university membership — instant activation, no student-ID
  // photo, no manual review wait. This flag only drives the UX; the
  // database enforces it from the auth identity itself
  // (auth_user_is_google_university + profile insert/update guards), so a
  // client claim can never self-verify an email/password account.
  isGoogleUniversity: boolean;
};

type AuthMetadata = {
  name?: string | null;
  full_name?: string | null;
  given_name?: string | null;
  family_name?: string | null;
  email_verified?: boolean | string | null;
};

type AuthIdentity = {
  provider?: string | null;
  identity_data?: AuthMetadata | null;
};

export function googleProfileFromUser(user: unknown): GoogleProfileInfo {
  const candidate = user as {
    name?: string | null;
    email?: string | null;
    user_metadata?: AuthMetadata | null;
    app_metadata?: {
      provider?: string | null;
      providers?: string[] | null;
    } | null;
    identities?: AuthIdentity[] | null;
  } | null;
  const metadata = candidate?.user_metadata ?? {};
  const hasGoogleIdentity = Boolean(
    candidate?.identities?.some((identity) => identity.provider === "google") ||
      candidate?.app_metadata?.provider === "google" ||
      candidate?.app_metadata?.providers?.includes("google"),
  );
  const googleIdentity = candidate?.identities?.find(
    (identity) => identity.provider === "google",
  )?.identity_data ?? {};
  const joinedName = [metadata.given_name ?? googleIdentity.given_name, metadata.family_name ?? googleIdentity.family_name]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ")
    .trim();
  const fullName = (
    metadata.full_name ??
    metadata.name ??
    googleIdentity.full_name ??
    googleIdentity.name ??
    candidate?.name ??
    joinedName
  )?.trim() || null;
  const verified = metadata.email_verified ?? googleIdentity.email_verified;
  return {
    fullName,
    emailVerified: verified === true || verified === "true",
    isGoogleUniversity:
      hasGoogleIdentity && isUniversityEmail(candidate?.email),
  };
}

// Implicit-flow landings (Google callback, password recovery) carry
// access_token + refresh_token in the URL hash. The SDK captures the
// params synchronously inside createClient (constructor _initialize
// parses the URL before its first await), but on success it clears the
// hash via `window.location.hash = ''` — which PUSHES a new history
// entry, so Back restores the token-bearing URL (refresh_token is
// long-lived), and on error landings it never clears the hash at all.
// Scrub the secret params with replaceState right after createClient
// returns (params already captured, session establishment unaffected),
// preserving non-secret params the pages still read (type=recovery,
// error/error_description) and the App Router history state.
const AUTH_HASH_SECRET_PARAMS = [
  "access_token",
  "refresh_token",
  "provider_token",
  "provider_refresh_token",
  "expires_in",
  "expires_at",
  "token_type",
];

function scrubAuthHashSecrets(): void {
  try {
    if (typeof window === "undefined" || !window.location.hash) return;
    const params = new URLSearchParams(
      window.location.hash.replace(/^#/, ""),
    );
    if (!AUTH_HASH_SECRET_PARAMS.some((key) => params.has(key))) return;
    for (const key of AUTH_HASH_SECRET_PARAMS) params.delete(key);
    const rest = params.toString();
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}${
        rest ? `#${rest}` : ""
      }`,
    );
  } catch {
    // Best-effort: a sandboxed frame may refuse replaceState; the
    // session flow must proceed either way.
  }
}

export function getSupabaseClient(): SupabaseClient | null {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || initializationFailed) return null;
  if (supabaseClient) return supabaseClient;
  try {
    supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    scrubAuthHashSecrets();
    return supabaseClient;
  } catch {
    initializationFailed = true;
    scrubAuthHashSecrets();
    return null;
  }
}

// Supabase client itself is the PostgREST client (.from/.rpc), same shape
// the Amplify backend client exposed — callers unchanged.
export function getDb(): SupabaseClient | null {
  return getSupabaseClient();
}

export interface AuthClientShape {
  signIn: {
    email: (args: { email: string; password: string }) => Promise<{ data: unknown; error: { message?: string } | null }>;
    google: () => Promise<{ error: { message?: string } | null; providerEnabled: boolean }>;
  };
  signUp: { email: (args: { email: string; password: string; name: string }) => Promise<{ data: unknown; error: { message?: string } | null }> };
  signOut: () => Promise<{ error: { message?: string } | null }>;
  getSession: () => Promise<{ data: { session?: { user?: { id?: string } } | null } | null }>;
  requestPasswordReset: (args: { email: string; redirectTo: string }) => Promise<{ error: { message?: string } | null }>;
  updatePassword: (password: string) => Promise<{ error: { message?: string } | null }>;
}

// Better-Auth-shaped wrapper over Supabase Auth so AuthClient/onboarding/
// profile call sites stay unchanged. Confirm-email must be OFF in the
// Supabase dashboard (manual student-ID activation is the trust gate).
export function getAuth(): AuthClientShape | null {
  const client = getSupabaseClient();
  if (!client) return null;
  return {
    signIn: {
      email: async ({ email, password }) => {
        const { data, error } = await client.auth.signInWithPassword({ email, password });
        return { data, error };
      },
      google: async () => {
        // Preflight the public auth settings so a not-yet-enabled provider
        // shows an honest Arabic message instead of dumping the student on
        // Supabase's raw error page. Enabling Google in Supabase is then the
        // only switch left; no client secret ever lives in this repo.
        // Bounded like the OSRM fetch in trip-tracking.ts: a hung
        // preflight on a spotty campus network left the Google button
        // busy until the browser's own network timeout, blocking the
        // primary login path. On timeout the catch below falls through
        // to the OAuth attempt, same as any other preflight read
        // failure. The typeof guard keeps the preflight itself (and its
        // provider-disabled message) working on browsers without
        // AbortSignal.timeout instead of throwing into the catch.
        try {
          const settingsResponse = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
            headers: { apikey: SUPABASE_ANON_KEY as string },
            signal:
              typeof AbortSignal.timeout === "function"
                ? AbortSignal.timeout(6000)
                : undefined,
          });
          if (settingsResponse.ok) {
            const settings = (await settingsResponse.json()) as {
              external?: { google?: boolean };
            };
            if (settings.external?.google !== true) {
              return { error: null, providerEnabled: false };
            }
          }
        } catch {
          // If settings cannot be read, let the OAuth attempt surface the
          // real network/provider error through the callback handling.
        }
        const { error } = await client.auth.signInWithOAuth({
          provider: "google",
          options: {
            redirectTo: `${window.location.origin}/auth/callback/`,
            queryParams: {
              hd: UNIVERSITY_EMAIL_DOMAIN,
              prompt: "select_account",
            },
          },
        });
        return { error, providerEnabled: true };
      },
    },
    signUp: {
      email: async ({ email, password, name }) => {
        const { data, error } = await client.auth.signUp({
          email,
          password,
          options: { data: { name: name.trim(), full_name: name.trim() } },
        });
        return { data, error };
      },
    },
    signOut: async () => {
      // Global scope revokes the refresh token everywhere, but the SDK
      // only removes the local session AFTER that revoke succeeds: a
      // failed request (offline / 5xx) resolves { error } with the
      // session still in storage, so every caller that navigated on
      // resolved-signOut left this device signed in (offline logout on
      // a shared phone; a rejected personal Google account keeping
      // its session). Local scope removes the local session BEFORE
      // its request, so fall back to it on any global error — this
      // device signs out even when the server cannot be reached, and
      // the original error still returns for callers that surface it.
      const { error } = await client.auth.signOut();
      if (!error) return { error: null };
      try {
        await client.auth.signOut({ scope: "local" });
      } catch {
        // Local removal runs before the local revoke request; a
        // throwing SIGNED_OUT subscriber must not resurrect the
        // session or abort the caller's purge/navigation.
      }
      return { error };
    },
    getSession: async () => {
      const { data } = await client.auth.getSession();
      return { data };
    },
    requestPasswordReset: async ({ email, redirectTo }) => {
      // Same-origin only: never forward an absolute external redirect
      // into a recovery email (open-redirect/phishing chain). A malformed
      // redirectTo makes new URL() throw synchronously — fall back to the
      // sign-in page, same as a cross-origin target, instead of rejecting
      // the reset request before it is even sent.
      let absolute = `${window.location.origin}/auth?mode=signin`;
      try {
        const target = new URL(redirectTo, window.location.origin);
        if (target.origin === window.location.origin) {
          absolute = target.toString();
        }
      } catch {
        // Keep the sign-in fallback.
      }
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: absolute,
      });
      return { error };
    },
    updatePassword: async (password) => {
      const { error } = await client.auth.updateUser({ password });
      return { error };
    },
  };
}

export type SessionUser = {
  id: string;
  email?: string | null;
  name?: string | null;
  emailVerified?: boolean;
  isGoogleUniversity?: boolean;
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
          user?: { id?: string; email?: string | null; name?: string | null; user_metadata?: AuthMetadata | null; app_metadata?: { provider?: string | null; providers?: string[] | null } | null; identities?: AuthIdentity[] | null } | null;
        } | null;
        user?: { id?: string; email?: string | null; name?: string | null; user_metadata?: AuthMetadata | null; app_metadata?: { provider?: string | null; providers?: string[] | null } | null; identities?: AuthIdentity[] | null } | null;
      } | null;
    } | null;
    const user =
      result?.data?.session?.user ?? result?.data?.user ?? null;
    if (!user?.id) return null;
    const googleProfile = googleProfileFromUser(user);
    return {
      id: user.id,
      email: user.email ?? null,
      name: googleProfile.fullName,
      emailVerified: googleProfile.emailVerified,
      isGoogleUniversity: googleProfile.isGoogleUniversity,
    };
  } catch {
    return null;
  }
}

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

