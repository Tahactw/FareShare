"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getSessionUser } from "@/lib/backend";

/**
 * Hero call-to-action buttons on the landing page. Signed-in students must
 * not be greeted with "sign in / create account" buttons (Gemini prompt,
 * 2026-12-09): they get an "open the app" action instead.
 */
export default function LandingCtas({
  variant = "onBlue",
}: {
  variant?: "onBlue" | "onLight";
}) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;

    async function check() {
      // Session is the only truth (2026-12-10): the old localStorage
      // fallback showed «افتح التطبيق» to signed-out visitors whose
      // browser still held a stale fareshare_user_id.
      try {
        const sessionUser = await getSessionUser();
        if (active) setSignedIn(Boolean(sessionUser?.id));
        return;
      } catch {
        if (active) setSignedIn(false);
      }
    }

    void check();

    // Post-login race guard: the session cookie can settle a beat after
    // the redirect lands here — one idempotent re-check shortly after
    // mount, mirroring useUserRole.
    const retry = window.setTimeout(() => {
      void check();
    }, 1500);

    const onFocus = () => {
      void check();
    };
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      window.clearTimeout(retry);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const onLight = variant === "onLight";
  const primaryCls = onLight
    ? "tap fs-btn-primary flex items-center justify-center px-6 py-3 text-base font-extrabold transition"
    : "tap flex items-center justify-center rounded-2xl border-2 border-white bg-white px-6 py-3 text-base font-extrabold text-[#1D4ED8] shadow-md transition hover:bg-blue-50";
  const secondaryCls = onLight
    ? "tap fs-btn-secondary flex items-center justify-center px-6 py-3 text-base transition"
    : "tap flex items-center justify-center rounded-2xl border border-white/40 bg-white/10 px-6 py-3 text-base font-bold text-white transition hover:bg-white/15";
  const ghostCls = onLight
    ? "tap flex items-center justify-center gap-1 rounded-xl px-4 py-3 text-base font-semibold text-[#0B63E5] transition hover:bg-sky-50"
    : "tap flex items-center justify-center gap-1 rounded-2xl px-4 py-3 text-base font-semibold text-blue-50 transition hover:bg-white/10";

  if (signedIn) {
    return (
      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <Link href="/home" className={primaryCls}>
          افتح التطبيق
        </Link>
        <Link href="/commute/new" className={secondaryCls}>
          اطلب مشوار
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-7 flex flex-col gap-3 sm:flex-row">
      <Link href="/auth?mode=signup" className={primaryCls}>
        اعمل حساب وابدأ
      </Link>
      <Link href="/auth?mode=signin" className={secondaryCls}>
        تسجيل الدخول
      </Link>
      <Link href="/home" className={ghostCls}>
        شوف الرحلات الأول
      </Link>
    </div>
  );
}
