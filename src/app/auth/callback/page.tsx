"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  getDb,
  getSupabaseClient,
  googleProfileFromUser,
  isUniversityEmail,
} from "@/lib/backend";
import { importGoogleAvatar } from "@/lib/upload";

function safeInternalPath(value: string | null): string | null {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : null;
}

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

export default function AuthCallbackPage() {
  const router = useRouter();
  const startedRef = useRef(false);
  const [message, setMessage] = useState("بنكمّل تسجيل دخولك بحساب الجامعة…");
  const [failed, setFailed] = useState(false);
  const [failedRedirect, setFailedRedirect] = useState<string | null>(null);

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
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
      const savedRedirect = safeInternalPath(
        window.localStorage.getItem("fareshare_auth_redirect"),
      );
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
      if (!user) {
        router.replace(`/auth?mode=signin&error=google_failed${redirectSuffix}`);
        return;
      }

      // `hd=hu.edu.eg` only hints the account picker. This is the actual
      // enforcement: a personal Google account never keeps a session here.
      if (!isUniversityEmail(user.email)) {
        await supabase.auth.signOut();
        try {
          window.localStorage.removeItem("fareshare_user_id");
          window.localStorage.removeItem("fareshare_user_email");
          window.localStorage.removeItem("fareshare_auth_redirect");
        } catch {
          // Storage cleanup is best-effort; the session is already gone.
        }
        router.replace(`/auth?mode=signin&error=university_email${redirectSuffix}`);
        return;
      }

      try {
        window.localStorage.setItem("fareshare_user_id", user.id);
        if (user.email) {
          window.localStorage.setItem(
            "fareshare_user_email",
            user.email.trim().toLowerCase(),
          );
        }
      } catch {
        // Session storage is authoritative; hints are only for shell UI.
      }

      const intendedRedirect = safeInternalPath(
        window.localStorage.getItem("fareshare_auth_redirect"),
      );

      const { data: profile, error: profileError } = await db
        .from("user_profiles")
        .select("user_id,avatar_key")
        .eq("user_id", user.id)
        .maybeSingle();

      if (!active) return;
      if (profileError) {
        // Keep the saved destination for the retry: the failed screen's
        // button carries it back to /auth as ?redirect=, and the next Google
        // tap re-saves it before the round-trip. Removing the key here (as
        // before) would strand the retry on /home.
        setFailedRedirect(intendedRedirect);
        setMessage("دخلت بحساب الجامعة، بس معرفناش نجيب بياناتك دلوقتي.");
        setFailed(true);
        return;
      }

      // Consume the saved destination only once the profile read succeeded.
      window.localStorage.removeItem("fareshare_auth_redirect");

      if (!profile) {
        // New Google account (or a password account that never finished):
        // faculty/gender/student-ID + manual activation still happen in
        // onboarding. Name/photo are read there from Google metadata.
        router.replace("/onboarding");
        return;
      }

      // Existing profile (including an account first created with a
      // password and now linked by the same university email): never make
      // a duplicate and never overwrite a photo the student chose. Only
      // fill an empty avatar from Google, best-effort.
      if (!profile.avatar_key) {
        const googleProfile = googleProfileFromUser(user);
        const avatarKey = await importGoogleAvatar(
          googleProfile.avatarUrl,
          user.id,
        );
        if (avatarKey && active) {
          await db
            .from("user_profiles")
            .update({ avatar_key: avatarKey })
            .eq("user_id", user.id)
            .is("avatar_key", null)
            .select("user_id");
        }
      }

      if (active) router.replace(intendedRedirect ?? "/home");
    }

    void finish().catch(() => {
      if (!active) return;
      setMessage("تسجيل Google ما كمّلش. جرّب تاني من صفحة الدخول.");
      setFailed(true);
    });

    return () => {
      active = false;
    };
  }, [router]);

  return (
    <main className="mx-auto flex min-h-[60svh] w-full max-w-[430px] flex-col items-center justify-center px-4 py-10 text-center">
      <div
        className="h-12 w-12 animate-pulse rounded-full border-4 border-[#2F3F44] border-t-[#FFB03A]"
        aria-hidden="true"
      />
      <h1 className="mt-6 text-xl font-bold text-[#F2F6F7]">لحظة واحدة</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[#9BAEB3]">{message}</p>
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
          className="tap mt-6 min-h-[48px] rounded-2xl bg-[#FF9605] px-6 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
        >
          ارجع لتسجيل الدخول
        </button>
      )}
    </main>
  );
}
