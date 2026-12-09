"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getAuth } from "@/lib/backend";

type AuthSessionResult = {
  data?: { user?: { id?: string | null } | null } | null;
};

/**
 * Hero call-to-action buttons on the landing page. Signed-in students must
 * not be greeted with "sign in / create account" buttons (Gemini prompt,
 * 2026-12-09): they get an "open the app" action instead.
 */
export default function LandingCtas() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;

    async function check() {
      let hasLocalUser = false;
      try {
        hasLocalUser = Boolean(window.localStorage.getItem("fareshare_user_id"));
      } catch {
        hasLocalUser = false;
      }

      if (hasLocalUser) {
        if (active) setSignedIn(true);
        return;
      }

      try {
        const auth = getAuth();
        if (auth) {
          const sessionResult = (await auth.getSession()) as AuthSessionResult;
          if (active) setSignedIn(Boolean(sessionResult.data?.user?.id));
          return;
        }
      } catch {
        // fall through to guest buttons
      }

      if (active) setSignedIn(false);
    }

    void check();

    const onFocus = () => {
      void check();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  if (signedIn) {
    return (
      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <Link
          href="/home"
          className="tap flex items-center justify-center rounded-2xl border-2 border-white bg-white px-6 py-3 text-base font-extrabold text-[#1D4ED8] shadow-md transition hover:bg-blue-50"
        >
          افتح التطبيق
        </Link>
        <Link
          href="/commute/new"
          className="tap flex items-center justify-center rounded-2xl border border-white/40 bg-white/10 px-6 py-3 text-base font-bold text-white transition hover:bg-white/15"
        >
          اطلب مشوار
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-7 flex flex-col gap-3 sm:flex-row">
      <Link
        href="/auth?mode=signup"
        className="tap flex items-center justify-center rounded-2xl border-2 border-white bg-white px-6 py-3 text-base font-extrabold text-[#1D4ED8] shadow-md transition hover:bg-blue-50"
      >
        اعمل حساب وابدأ
      </Link>
      <Link
        href="/auth?mode=signin"
        className="tap flex items-center justify-center rounded-2xl border border-white/40 bg-white/10 px-6 py-3 text-base font-bold text-white transition hover:bg-white/15"
      >
        تسجيل الدخول
      </Link>
      <Link
        href="/home"
        className="tap flex items-center justify-center gap-1 rounded-2xl px-4 py-3 text-base font-semibold text-blue-50 transition hover:bg-white/10"
      >
        شوف الرحلات الأول
      </Link>
    </div>
  );
}
