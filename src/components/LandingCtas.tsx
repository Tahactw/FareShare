"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { loadBackend } from "@/lib/backend-lazy";
import { haptic } from "@/lib/haptics";

/**
 * Hero call-to-action buttons on the landing page.
 *
 * The landing is the GUEST front door only (Taha, 2026-12-10: «يعني ايه
 * ادخل التطبيق الاقي زرار ادخل التطبيق، اومال انا فين!»). A signed-in
 * student who lands here is sent straight to /home — there is no "open
 * the app" button for someone already inside the app. Guests get the two
 * real actions: create an account, or sign in.
 */
export default function LandingCtas() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const router = useRouter();

  useEffect(() => {
    let active = true;

    async function check() {
      // Session is the only truth (2026-12-10): no localStorage fallback —
      // a stale stored id must never resurrect a signed-in state.
      try {
        const { getSessionUser } = await loadBackend();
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

  // Signed-in: the redirect above is already taking them to /home.
  if (signedIn) return null;

  const vibrate = () => haptic("tap");

  return (
    <div className="mt-3.5 space-y-2">
      <Link
        href="/auth?mode=signup"
        className="fs-btn-primary tap w-full"
        onClick={vibrate}
      >
        ابدأ — إيميل الجامعة أو بطاقة طالب
        <ArrowLeft className="h-5 w-5 shrink-0" strokeWidth={2.4} aria-hidden="true" />
      </Link>
      <Link
        href="/auth?mode=signin"
        className="fs-btn-secondary tap w-full"
        onClick={vibrate}
      >
        عندي حساب بالفعل — تسجيل الدخول
      </Link>
    </div>
  );
}
