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

  // Taha's flat 2D doodly buttons (2026-12-10, final CTA design):
  // hand-drawn boiling white borders, citrus primary with outlined
  // lettering and a wiggling doodle arrow, transparent secondary with an
  // orange squiggle that draws itself on hover. Styles: globals.css
  // (.fs-flat-*); the boil filter def is inlined below.
  const vibrate = () => navigator.vibrate?.(12);

  return (
    <div className="fs-flat-stack mt-7">
      <svg
        width="0"
        height="0"
        style={{ position: "absolute", pointerEvents: "none" }}
        aria-hidden="true"
      >
        <defs>
          <filter id="fsFlatBoil" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.03"
              numOctaves="2"
              seed="1"
              result="n"
            >
              <animate
                attributeName="seed"
                values="1;2;3;4;1"
                dur="0.8s"
                calcMode="discrete"
                repeatCount="indefinite"
              />
            </feTurbulence>
            <feDisplacementMap
              in="SourceGraphic"
              in2="n"
              scale="1.8"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>
      <Link
        href="/auth?mode=signup"
        className="fs-flat-btn fs-flat-primary"
        onClick={vibrate}
      >
        <svg
          className="fs-flat-border"
          preserveAspectRatio="none"
          viewBox="0 0 340 68"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="334" height="62" rx="31" ry="31" />
        </svg>
        <span>ابدأ الآن</span>
        <svg className="fs-flat-arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M 19 12.2 C 14.5 11.7 10 12.4 5.5 12" stroke="#1A1A1A" strokeWidth="5.2" strokeLinecap="round" />
          <path d="M 10.5 7 C 8.5 9.2 6.8 10.8 5 12 C 7 13.5 8.8 15 10.8 17" stroke="#1A1A1A" strokeWidth="5.2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M 19 12.2 C 14.5 11.7 10 12.4 5.5 12" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M 10.5 7 C 8.5 9.2 6.8 10.8 5 12 C 7 13.5 8.8 15 10.8 17" stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </Link>
      <Link
        href="/auth?mode=signin"
        className="fs-flat-btn fs-flat-secondary"
        onClick={vibrate}
      >
        <svg
          className="fs-flat-border"
          preserveAspectRatio="none"
          viewBox="0 0 340 68"
          aria-hidden="true"
        >
          <rect x="3" y="3" width="334" height="62" rx="31" ry="31" />
        </svg>
        <span
          style={{
            display: "inline-flex",
            flexDirection: "column",
            alignItems: "center",
            lineHeight: 1.25,
          }}
        >
          <span>تسجيل الدخول</span>
          <svg className="fs-flat-squiggle" viewBox="0 0 110 10" fill="none" aria-hidden="true">
            <path d="M 4 6 Q 22 2 40 6 T 76 5 T 106 6" />
          </svg>
        </span>
      </Link>
    </div>
  );
}
