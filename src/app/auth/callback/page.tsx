"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  closeDeliveredNotifications,
  releasePushSubscription,
} from "@/lib/push";
import { safeInternalPath } from "@/lib/safe-redirect";
import { clearPageCache } from "@/lib/page-cache";
import {
  getAuth,
  getDb,
  getLiveSessionUserId,
  getSupabaseClient,
  isUniversityEmail,
} from "@/lib/backend";

function oauthErrorCode(): string | null {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const error = query.get("error") ?? hash.get("error");
  const description = (
    query.get("error_description") ??
    hash.get("error_description") ??
    ""
  ).toLowerCase();
  if (!error && !description) return null;
  if (error === "access_denied" || description.includes("cancel")) {
    return "google_cancelled";
  }
  return "google_failed";
}

// Best-effort read of the saved post-login destination. Storage can throw
// synchronously (blocked cookies/storage, private-mode quotas); a hint
// read must never abort sign-in completion or its failure redirects.
function savedRedirectHint(): string | null {
  try {
    return window.localStorage.getItem("fareshare_auth_redirect");
  } catch {
    return null;
  }
}

export default function AuthCallbackPage() {
  const router = useRouter();
  const startedAttemptRef = useRef(-1);
  const [attempt, setAttempt] = useState(0);
  const [canRetryProfile, setCanRetryProfile] = useState(false);
  const [message, setMessage] = useState("بنكمّل تسجيل دخولك بحساب الجامعة…");
  const [failed, setFailed] = useState(false);
  const [failedRedirect, setFailedRedirect] = useState<string | null>(null);

  useEffect(() => {
    if (startedAttemptRef.current === attempt) return;
    startedAttemptRef.current = attempt;
    let active = true;

    async function finish() {
      const supabase = getSupabaseClient();
      const db = getDb();
      if (!supabase || !db) {
        router.replace("/auth?mode=signin&error=google_failed");
        return;
      }

      // The saved destination (if any) is carried on every early failure
      // redirect below, so the retry round-trip lands where the user was
      // headed instead of /home (same pattern as the profileError branch).
      // Pure read — the key is still consumed (removed) only on success.
      const savedRedirect = safeInternalPath(savedRedirectHint());
      const redirectSuffix = savedRedirect
        ? `&redirect=${encodeURIComponent(savedRedirect)}`
        : "";

      const callbackError = oauthErrorCode();
      if (callbackError) {
        router.replace(`/auth?mode=signin&error=${callbackError}${redirectSuffix}`);
        return;
      }

      // Implicit flow is the configured client default: detectSessionInUrl
      // consumes the returned hash during client initialization. getSession
      // waits for that initialization; the listener covers a slow exchange.
      let { data } = await supabase.auth.getSession();
      if (!data.session) {
        data = await new Promise((resolve) => {
          const timeout = window.setTimeout(() => {
            subscription.unsubscribe();
            resolve({ session: null });
          }, 8000);
          const {
            data: { subscription },
          } = supabase.auth.onAuthStateChange((_event, session) => {
            if (!session) return;
            window.clearTimeout(timeout);
            subscription.unsubscribe();
            resolve({ session });
          });
        });
      }

      const user = data.session?.user;
      if (!active) return;
      // Cross-tab guard: the Supabase session is shared across tabs, so
      // another tab may sign out / switch account while this callback is
      // mid-flight. Every consequential step below (push release,
      // signOut, hint writes, navigation) must re-prove the live session
      // is still THIS user; if it changed, abort silently — the other
      // tab owns the session now and a stale callback must not sign it
      // out, overwrite its hints, or navigate it by this account's state.
      const stillSameUser = async () =>
        user != null && (await getLiveSessionUserId()) === user.id;
      if (!user) {
        router.replace(`/auth?mode=signin&error=google_failed${redirectSuffix}`);
        return;
      }

      // `hd=hu.edu.eg` only hints the account picker. This is the actual
      // enforcement: a personal Google account never keeps a session here.
      if (!isUniversityEmail(user.email)) {
        if (!(await stillSameUser())) return;
        await releasePushSubscription();
        if (!(await stillSameUser())) return;
        // Through the backend wrapper: a failed global revoke must
        // still clear this device (local-scope fallback), or the
        // rejected personal account keeps its session.
        await getAuth()?.signOut();
        try {
          window.localStorage.removeItem("fareshare_user_id");
          window.localStorage.removeItem("fareshare_campus_id");
          window.localStorage.removeItem("fareshare_user_email");
          window.localStorage.removeItem("fareshare_auth_redirect");
          window.localStorage.removeItem("fareshare_preview_trip");
          window.localStorage.removeItem("fareshare_preview_intent");
          window.localStorage.removeItem("fareshare_preview");
          // #1352: TripLiveTracking's cross-tab keys embed the
          // tripId in the key name (fs-tracking-owner-<tripId> /
          // fs-tracking-stop-<tripId>); sweep both prefixes so
          // they do not outlive sign-out on a shared device.
          // Collect first: removing while iterating by index
          // skips keys.
          const trackingKeys: string[] = [];
          for (let i = 0; i < window.localStorage.length; i += 1) {
            const key = window.localStorage.key(i);
            if (
              key?.startsWith("fs-tracking-owner-") ||
              key?.startsWith("fs-tracking-stop-")
            ) {
              trackingKeys.push(key);
            }
          }
          for (const key of trackingKeys) {
            window.localStorage.removeItem(key);
          }
        } catch {
          // Storage cleanup is best-effort; the session is already gone.
        }
        try {
          // #1333: purge the sessionStorage commute draft (home
          // destination) so the next account on this tab never sees
          // it pre-filled. Separate try: one storage failing must
          // not skip the other. #1343: same for fs-scroll-positions,
          // whose route keys carry trip IDs; the event also clears
          // SmoothScroll's in-memory map so it cannot re-persist them
          // after this soft navigation.
          window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
          window.sessionStorage.removeItem("fareshare_commute_draft");
          window.sessionStorage.removeItem("fs-scroll-positions");
        } catch {
          // Best-effort draft cleanup.
        }
        router.replace(`/auth?mode=signin&error=university_email${redirectSuffix}`);
        return;
      }

      if (!(await stillSameUser())) return;
      // #1394: delivered push notifications carry the previous
      // account's name/destination/trip URL in the tray; close them
      // with the rest of the purge. Fire-and-forget, never blocks.
      // (The non-university rejection above reaches the same close
      // via releasePushSubscription.)
      // #1430: same for the SW page cache (visited-route history).
      closeDeliveredNotifications();
      clearPageCache();
      // #1366: purge the previous account's keys before writing the
      // new hint — the same set the sign-out sites clear (minus
      // fareshare_auth_redirect, which stays consume-after-success
      // below). Sign-in can follow session expiry or happen while
      // another account is still signed in on a shared device, and
      // then the new account would inherit the old campus hint,
      // preview trip, tracking keys, commute draft and scroll
      // positions. Unconditional: conditioning on the stored
      // user_id hint misses cases where that hint was already
      // removed while the other keys remain. Includes the legacy
      // fareshare_user_email (#1304, nothing reads it).
      try {
        window.localStorage.removeItem("fareshare_user_id");
        window.localStorage.removeItem("fareshare_campus_id");
        window.localStorage.removeItem("fareshare_user_email");
        window.localStorage.removeItem("fareshare_preview_trip");
        window.localStorage.removeItem("fareshare_preview_intent");
        window.localStorage.removeItem("fareshare_preview");
        // #1352: tracking keys embed the tripId in the key name;
        // sweep both prefixes, collecting before removing so index
        // iteration does not skip keys.
        const trackingKeys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (
            key?.startsWith("fs-tracking-owner-") ||
            key?.startsWith("fs-tracking-stop-")
          ) {
            trackingKeys.push(key);
          }
        }
        for (const key of trackingKeys) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Storage cleanup is best-effort; the session is authoritative.
      }
      try {
        // #1333/#1343: sessionStorage commute draft (home
        // destination) and scroll positions (trip route keys);
        // the event also clears SmoothScroll's in-memory map so it
        // cannot re-persist them after this soft navigation.
        // Separate try: one storage failing must not skip the other.
        window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
        window.sessionStorage.removeItem("fareshare_commute_draft");
        window.sessionStorage.removeItem("fs-scroll-positions");
      } catch {
        // Best-effort draft cleanup.
      }
      try {
        window.localStorage.setItem("fareshare_user_id", user.id);
      } catch {
        // Session storage is authoritative; hints are only for shell UI.
      }

      const intendedRedirect = safeInternalPath(savedRedirectHint());

      const { data: profile, error: profileError } = await db
        .from("user_profiles")
        .select("user_id,avatar_key")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!active) return;
      if (!(await stillSameUser())) return;
      if (profileError) {
        // Keep the saved destination for the retry: the failed screen's
        // button carries it back to /auth as ?redirect=, and the next Google
        // tap re-saves it before the round-trip. Removing the key here (as
        // before) would strand the retry on /home.
        setFailedRedirect(intendedRedirect);
        setCanRetryProfile(true);
        setMessage("دخلت بحساب الجامعة، بس معرفناش نجيب بياناتك دلوقتي. دوس «حاول تاني» وهنحاول نجيبها من غير ما تسجّل من الأول.");
        setFailed(true);
        return;
      }

      // Consume the saved destination only once the profile read succeeded.
      try {
        window.localStorage.removeItem("fareshare_auth_redirect");
      } catch {
        // Best-effort cleanup; navigation below must still happen.
      }

      if (!profile) {
        // New Google account (or a password account that never finished):
        // faculty/gender/student-ID + manual activation still happen in
        // onboarding. Name is read there from Google metadata; the profile
        // photo is optional and only ever added by the student.
        router.replace("/onboarding");
        return;
      }

      // Existing profile (including an account first created with a
      // password and now linked by the same university email): never make
      // a duplicate. Profile photo is the student's choice — never import
      // one from Google (university accounts have none anyway).

      if (active) router.replace(intendedRedirect ?? "/home");
    }

    void finish().catch(() => {
      if (!active) return;
      // Keep the saved destination on the back button, same as every
      // other failure path above; dropping it strands the retry on /home.
      setFailedRedirect(safeInternalPath(savedRedirectHint()));
      setMessage("تسجيل Google ما كمّلش. اتأكد من النت وجرّب تاني من صفحة الدخول.");
      setFailed(true);
    });

    return () => {
      active = false;
    };
  }, [router, attempt]);

  return (
    <main
      aria-labelledby="auth-callback-title"
      aria-busy={!failed}
      className="mx-auto flex min-h-[60svh] w-full max-w-[430px] flex-col items-center justify-center px-4 py-10 text-center"
    >
      {!failed && (
        <div
          className="h-12 w-12 animate-pulse motion-reduce:animate-none rounded-full border-4 border-[var(--fs-border)] border-t-[var(--fs-brand-text)]"
          aria-hidden="true"
        />
      )}
      <h1 id="auth-callback-title" className="mt-6 text-xl font-bold text-[var(--fs-text)]">{failed ? "حصلت مشكلة" : "لحظة واحدة"}</h1>
      <p role={failed ? "alert" : "status"} className="mt-2 text-[15px] leading-relaxed text-[var(--fs-text-muted)]">{message}</p>
      {failed && canRetryProfile && (
        <button
          type="button"
          onClick={() => {
            // Session is already valid; only the profile read failed.
            // Re-running finish() is idempotent (getSession + hints +
            // profile query; saved redirect not yet consumed) and keeps
            // every stillSameUser cross-tab guard.
            setCanRetryProfile(false);
            setFailed(false);
            setMessage("بنكمّل تسجيل دخولك بحساب الجامعة…");
            setAttempt((value) => value + 1);
          }}
          aria-label="حاول تاني تجيب بياناتك من غير ما تسجّل من الأول"
          className="tap mt-6 min-h-[48px] rounded-2xl bg-[var(--fs-brand)] px-6 py-3 font-bold text-[var(--fs-ink)] transition active:scale-[0.98]"
        >
          حاول تاني
        </button>
      )}
      {failed && (
        <button
          type="button"
          onClick={() =>
            router.replace(
              failedRedirect
                ? `/auth?mode=signin&redirect=${encodeURIComponent(failedRedirect)}`
                : "/auth?mode=signin",
            )
          }
          className={canRetryProfile ? "tap mt-3 min-h-[48px] rounded-2xl border border-[var(--fs-border)] px-6 py-3 font-bold text-[var(--fs-text)] transition active:scale-[0.98]" : "tap mt-6 min-h-[48px] rounded-2xl bg-[var(--fs-brand)] px-6 py-3 font-bold text-[var(--fs-ink)] transition active:scale-[0.98]"}
        >
          ارجع لتسجيل الدخول
        </button>
      )}
    </main>
  );
}
