"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getSessionUser } from "@/lib/backend";

/**
 * Hero call-to-action buttons on the landing page.
 *
 * The landing is the GUEST front door only (Taha, 2026-12-10: «يعني ايه
 * ادخل التطبيق الاقي زرار ادخل التطبيق، اومال انا فين!»). A signed-in
 * student who lands here is sent straight to /home — there is no "open
 * the app" button for someone already inside the app. Guests get the two
 * real actions: create an account, or sign in.
 */
export default function LandingCtas({
  variant = "onBlue",
}: {
  variant?: "onBlue" | "onLight";
}) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const router = useRouter();

  useEffect(() => {
    let active = true;

    async function check() {
      // Session is the only truth (2026-12-10): no localStorage fallback —
      // a stale stored id must never resurrect a signed-in state.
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

  useEffect(() => {
    if (signedIn) router.replace("/home");
  }, [signedIn, router]);

  const onLight = variant === "onLight";
  const primaryCls = onLight
    ? "tap fs-btn-primary flex items-center justify-center px-6 py-3 text-base font-extrabold transition"
    : "tap flex items-center justify-center rounded-2xl border-2 border-white bg-white px-6 py-3 text-base font-extrabold text-[#FFB03A] shadow-md transition hover:bg-blue-50";
  const secondaryCls = onLight
    ? "tap fs-btn-secondary flex items-center justify-center px-6 py-3 text-base transition"
    : "tap flex items-center justify-center rounded-2xl border border-white/40 bg-white/10 px-6 py-3 text-base font-bold text-white transition hover:bg-white/15";

  // Signed-in: the redirect above is already taking them to /home.
  if (signedIn) return null;

  return (
    <div className="mt-7 flex flex-col gap-3 sm:flex-row">
      <Link href="/auth?mode=signup" className={primaryCls}>
        اعمل حساب وابدأ
      </Link>
      <Link href="/auth?mode=signin" className={secondaryCls}>
        تسجيل الدخول
      </Link>
    </div>
  );
}
