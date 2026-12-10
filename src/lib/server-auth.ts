// Round 13: server-side session validation for the presigned-URL routes.
// The browser client keeps its session in a first-party cookie on the app's
// host (auth.sessionStore: "cookie" in src/lib/backend.ts), which
// createServerAuth reads and validates against the backend. The minted JWT
// is then used for an RLS-scoped self-read of the caller's role_flags.
import { createServerAuth } from "@aws-amplifygen3/auth-js/server";

const BACKEND_URL = process.env.NEXT_PUBLIC_AMPLIFY_BACKEND_URL?.trim();
const PUBLISHABLE_KEY =
  process.env.NEXT_PUBLIC_AMPLIFY_BACKEND_PUBLISHABLE_KEY?.trim();

export interface ServerSession {
  userId: string;
  accessToken: string;
}

export async function getServerSession(
  request: Request,
): Promise<ServerSession | null> {
  if (!BACKEND_URL || !PUBLISHABLE_KEY) {
    return null;
  }
  try {
    const auth = createServerAuth({
      baseUrl: `${BACKEND_URL}/auth`,
      publishableKey: PUBLISHABLE_KEY,
      headers: request.headers,
    });
    const { data, error } = await auth.getSession();
    if (error || !data?.session?.user?.id) {
      return null;
    }
    const accessToken = (
      data.session as unknown as { access_token?: string }
    ).access_token;
    if (!accessToken) {
      return null;
    }
    return { userId: data.session.user.id, accessToken };
  } catch {
    return null;
  }
}

/** Reads the caller's own profile row (RLS: own-or-admin) and reports admin. */
export async function isSessionAdmin(
  session: ServerSession,
): Promise<boolean> {
  if (!BACKEND_URL || !PUBLISHABLE_KEY) {
    return false;
  }
  try {
    const res = await fetch(
      `${BACKEND_URL}/rest/user_profiles?user_id=eq.${encodeURIComponent(
        session.userId,
      )}&select=role_flags`,
      {
        headers: {
          apikey: PUBLISHABLE_KEY,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) {
      return false;
    }
    const rows = (await res.json()) as Array<{ role_flags?: string[] }>;
    return (rows?.[0]?.role_flags ?? []).includes("admin");
  } catch {
    return false;
  }
}

/**
 * Orphan-cleanup guard for /api/delete-object: reports whether any
 * verification_submissions row references this S3 key (RLS own-or-admin, so
 * the caller's token sees their own rows). Fail closed — "unknown" (missing
 * env, failed query, malformed response) must block the delete; a leftover
 * orphan object is acceptable, deleting a referenced document is not. This
 * also covers the ambiguous insert failure where the row committed
 * server-side but the client saw an error.
 */
export async function verificationKeyReference(
  session: ServerSession,
  key: string,
): Promise<"referenced" | "unreferenced" | "unknown"> {
  if (!BACKEND_URL || !PUBLISHABLE_KEY) {
    return "unknown";
  }
  try {
    const res = await fetch(
      `${BACKEND_URL}/rest/verification_submissions?s3_object_key=eq.${encodeURIComponent(
        key,
      )}&select=id&limit=1`,
      {
        headers: {
          apikey: PUBLISHABLE_KEY,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) {
      return "unknown";
    }
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) {
      return "unknown";
    }
    return rows.length > 0 ? "referenced" : "unreferenced";
  } catch {
    return "unknown";
  }
}

// Avatar keys are generated per-user under their own avatars/<userId>/ prefix,
// so a key under the caller's prefix can only be referenced by the caller's own
// profile row (the delete route enforces match[1] === session.userId). This
// blocks deleting a live avatar, including the TOCTOU case where the profile
// update committed but the client saw a network error.
export async function avatarKeyReference(
  session: ServerSession,
  key: string,
): Promise<"referenced" | "unreferenced" | "unknown"> {
  if (!BACKEND_URL || !PUBLISHABLE_KEY) {
    return "unknown";
  }
  try {
    const res = await fetch(
      `${BACKEND_URL}/rest/user_profiles?avatar_key=eq.${encodeURIComponent(
        key,
      )}&select=user_id&limit=1`,
      {
        headers: {
          apikey: PUBLISHABLE_KEY,
          Authorization: `Bearer ${session.accessToken}`,
        },
      },
    );
    if (!res.ok) {
      return "unknown";
    }
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) {
      return "unknown";
    }
    return rows.length > 0 ? "referenced" : "unreferenced";
  } catch {
    return "unknown";
  }
}
