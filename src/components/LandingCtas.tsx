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
export default function LandingCtas() {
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

  // Signed-in: the redirect above is already taking them to /home.
  if (signedIn) return null;

  // Taha's interactive pill buttons (2026-12-10, «استخدم دول بدل دول»):
  // tactile white-lip pills — citrus primary with a sliding arrow badge,
  // dark secondary with a spinning perimeter glow and rolling label.
  // Styles live in globals.css (.fs-pill-*).
  const tapAnim = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const el = e.currentTarget;
    el.classList.add("is-animating");
    window.setTimeout(() => el.classList.remove("is-animating"), 600);
    navigator.vibrate?.(12);
  };

  return (
    <div className="fs-mobile-stack mt-7">
      <Link
        href="/auth?mode=signup"
        className="fs-pill fs-pill-primary"
        onClick={tapAnim}
      >
        <span className="fs-pill-lip" aria-hidden="true" />
        <span className="fs-pill-face">
          <span className="fs-pill-gloss" aria-hidden="true" />
          <span>ابدأ الآن</span>
          <span className="fs-arrow-badge" aria-hidden="true">
            <svg
              className="fs-arrow-svg fs-arrow-main"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
            <svg
              className="fs-arrow-svg fs-arrow-clone"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
          </span>
        </span>
      </Link>
      <Link
        href="/auth?mode=signin"
        className="fs-pill fs-pill-secondary"
        onClick={tapAnim}
      >
        <span className="fs-pill-lip" aria-hidden="true" />
        <span className="fs-pill-face">
          <span className="fs-pill-gloss" aria-hidden="true" />
          <span className="fs-perimeter-glow" aria-hidden="true" />
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
            <polyline points="10 17 15 12 10 7" />
            <line x1="15" y1="12" x2="3" y2="12" />
          </svg>
          <span className="fs-text-slot">
            <span className="fs-text-line">تسجيل الدخول</span>
            <span className="fs-text-line fs-text-clone" aria-hidden="true">
              تسجيل الدخول
            </span>
          </span>
        </span>
      </Link>
    </div>
  );
}
