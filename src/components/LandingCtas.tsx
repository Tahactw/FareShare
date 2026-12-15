"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { loadBackend } from "@/lib/backend-lazy";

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

  // Taha's ink CTA, quality pass #2 (2026-12-15): the hand-drawn frame
  // stays as the signature, but as ONE static thin line (no boil
  // wobble), 56px tall, 17/700 ink lettering with no text-stroke.
  // Styles: globals.css (.fs-ink-*).
  const vibrate = () => navigator.vibrate?.(12);

  // Thin hand frame: outer + inner path as an even-odd ring (~2.4 units
  // on a 340x60 viewBox), slightly irregular so it still reads as ink.
  const frame =
    "M 22 3.6 C 110 2.8 230 3.2 318 3.6 C 330 3.8 337 11 337 22 L 337 38 C 337 49 330 56.2 318 56.4 C 230 57.2 110 56.8 22 56.4 C 10 56.2 3 49 3 38 L 3 22 C 3 11 10 3.8 22 3.6 Z " +
    "M 22.4 5.2 C 110 4.4 230 4.8 317.6 5.2 C 328.6 5.4 335.4 12 335.4 22 L 335.4 38 C 335.4 48 328.6 54.6 317.6 54.8 C 230 55.6 110 55.2 22.4 54.8 C 11.4 54.6 4.6 48 4.6 38 L 4.6 22 C 4.6 12 11.4 5.4 22.4 5.2 Z";
  const fill =
    "M 22.4 4.9 C 110 4.1 230 4.5 317.6 4.9 C 328.9 5.1 335.7 11.8 335.7 22 L 335.7 38 C 335.7 48.2 328.9 54.9 317.6 55.1 C 230 55.9 110 55.5 22.4 55.1 C 11.1 54.9 4.3 48.2 4.3 38 L 4.3 22 C 4.3 11.8 11.1 5.1 22.4 4.9 Z";

  return (
    <div className="fs-ink-stack mt-6">
      <svg
        width="0"
        height="0"
        style={{ position: "absolute", pointerEvents: "none" }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="fsCitrusGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFB03A" />
            <stop offset="100%" stopColor="#FF9605" />
          </linearGradient>
        </defs>
      </svg>
      <Link
        href="/auth?mode=signup"
        className="fs-ink-btn fs-ink-primary"
        onClick={vibrate}
      >
        <svg
          className="fs-ink-svg"
          preserveAspectRatio="none"
          viewBox="0 0 340 60"
          aria-hidden="true"
        >
          <path fill="url(#fsCitrusGrad)" d={fill} />
          <path className="fs-ink-path-dark" fillRule="evenodd" d={frame} />
        </svg>
        <span className="fs-ink-content">
          <span>ابدأ الآن</span>
          <svg className="fs-ink-arrow" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <path
              fill="#171717"
              d="M 23.5 11.6 C 18.4 11.2 13.8 11.5 11.6 11.6 C 12.6 10.3 13.8 9 14.5 8 C 15.6 6.5 13.4 4.4 11.7 5.5 C 8.8 7.4 5.5 10.6 3.6 12.7 C 2.6 13.8 2.7 15.5 3.8 16.5 C 6.1 18.5 9.1 21.1 11.8 22.8 C 13.5 23.9 15.8 21.7 14.5 20.1 C 13.8 19.2 12.7 18.1 11.7 17 C 14.3 17.2 18.8 17.3 23.4 16.6 C 25.7 16.3 25.8 11.8 23.5 11.6 Z"
            />
          </svg>
        </span>
      </Link>
      <Link
        href="/auth?mode=signin"
        className="fs-ink-btn fs-ink-secondary"
        onClick={vibrate}
      >
        <svg
          className="fs-ink-svg"
          preserveAspectRatio="none"
          viewBox="0 0 340 60"
          aria-hidden="true"
        >
          <path className="fs-sec-fill" d={fill} />
          <path className="fs-ink-path" fillRule="evenodd" d={frame} />
        </svg>
        <span className="fs-ink-content">
          <span
            style={{
              display: "inline-flex",
              flexDirection: "column",
              alignItems: "center",
              lineHeight: 1.25,
            }}
          >
            <span>تسجيل الدخول</span>
            <svg className="fs-ink-squiggle" viewBox="0 0 120 11" fill="none" aria-hidden="true">
              <path d="M 4 6.5 Q 24 2 44 6.5 T 82 5.5 T 116 6.5" />
            </svg>
          </span>
        </span>
      </Link>
    </div>
  );
}
