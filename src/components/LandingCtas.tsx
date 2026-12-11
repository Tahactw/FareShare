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

  // Taha's ink-edged buttons (2026-12-10, final CTA design): hand-drawn
  // variable-thickness ink borders boiling through 3 frames, citrus
  // primary with outlined Playpen lettering, dark secondary with an
  // orange squiggle underline. Styles: globals.css (.fs-ink-*).
  const vibrate = () => navigator.vibrate?.(12);

  return (
    <div className="fs-ink-stack mt-7">
      <svg
        width="0"
        height="0"
        style={{ position: "absolute", pointerEvents: "none" }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="fsCitrusGrad" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#FFB703" />
            <stop offset="52%" stopColor="#FF8800" />
            <stop offset="100%" stopColor="#E8451E" />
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
          viewBox="0 0 340 76"
          aria-hidden="true"
        >
          <path fill="url(#fsCitrusGrad)" d="M 40 9 C 102 6.8 236 7.5 299 9 C 319 9.5 331 21 331 38 C 331 55 318 67 298 67.2 C 236 68.5 102 68 41 67 C 21 66.5 9 54.5 9 38 C 9 21.5 21 9.5 40 9 Z" />
          <g className="fs-ink-frame fs-ink-f1">
            <path className="fs-ink-path" fillRule="evenodd" d="M 39 5.5 C 102 4.6 238 6.4 300 7.4 C 321.5 7.8 334.5 20.2 334.2 38 C 333.8 56.5 320.5 71 298 70.8 C 234 70.2 103 69.2 40 68.6 C 18.5 68.4 5.5 55.8 5.8 38 C 6.2 19.2 18.5 5.8 39 5.5 Z M 41 11.4 C 23.2 11.8 11.8 22.8 11.6 38 C 11.4 53.5 22.5 65.2 41 65.6 C 104 66.8 234 65.4 297 64.6 C 315.8 64.4 328.8 53.6 329.2 38 C 329.6 22.2 317.8 9.6 299 9.2 C 237 8.2 102 9.4 41 11.4 Z" />
            <path className="fs-ink-path" d="M 294 3.4 C 306 3.2 317 5.6 325 11.5 C 326.2 12.4 324.8 13.8 323.5 12.9 C 316 7.8 305.5 5.4 294 5.2 C 292.6 5.2 292.6 3.4 294 3.4 Z" />
          </g>
          <g className="fs-ink-frame fs-ink-f2">
            <path className="fs-ink-path" fillRule="evenodd" d="M 40 6.2 C 104 5.2 236 5.8 300.5 6.8 C 322.2 7.2 335 19.8 334.6 38.4 C 334.2 57.2 320 70.4 297.5 70.2 C 233.5 69.8 102.5 70 40.5 69.2 C 18 68.9 5.2 56.2 5.4 37.8 C 5.6 18.8 18.8 6.5 40 6.2 Z M 41.5 11.8 C 23.6 12.2 12.2 23.2 11.8 38.2 C 11.5 53.2 22.8 64.8 41.2 65.2 C 104.5 66.4 233.8 65.8 297.2 64.8 C 316.2 64.5 329.2 53.2 329.5 37.8 C 329.8 22 318.2 9.2 299.2 8.8 C 237.5 8 102.5 9.8 41.5 11.8 Z" />
            <path className="fs-ink-path" d="M 46 72.4 C 34 72.8 23 70.4 15 64.6 C 13.8 63.7 15.2 62.2 16.5 63.1 C 24 68.2 34.5 70.4 46 70.6 C 47.4 70.6 47.4 72.4 46 72.4 Z" />
          </g>
          <g className="fs-ink-frame fs-ink-f3">
            <path className="fs-ink-path" fillRule="evenodd" d="M 38.6 5.8 C 101.5 5 237.5 6.8 299.5 7.6 C 321 8 334 20.6 333.8 37.6 C 333.5 56 321 71.2 298.5 71 C 234.5 70.4 103.5 69 39.5 68.4 C 19 68.2 6 55.4 6.2 38.4 C 6.4 19.6 18.2 6.1 38.6 5.8 Z M 40.6 11.2 C 22.8 11.6 11.4 22.4 11.4 37.8 C 11.4 53.8 22.2 65.5 40.8 65.8 C 103.6 67 234.4 65 296.8 64.4 C 315.4 64.2 328.4 54 328.8 38.2 C 329.2 22.6 317.4 10 298.6 9.5 C 236.6 8.6 101.6 9.2 40.6 11.2 Z" />
            <path className="fs-ink-path" d="M 296 3.8 C 308 3.6 318.5 6.2 326.2 12.2 C 327.2 13 325.8 14.2 324.6 13.4 C 317.4 8.2 307 5.8 296 5.6 C 294.6 5.6 294.6 3.8 296 3.8 Z" />
          </g>
        </svg>
        <span className="fs-ink-content">
          <span>ابدأ الآن</span>
          <svg className="fs-ink-arrow" viewBox="0 0 28 28" fill="none" aria-hidden="true">
            <path fill="#1A1A1A" d="M 23.5 11.2 C 18.2 10.8 13.6 11.2 11.4 11.3 C 12.5 9.9 13.8 8.5 14.6 7.4 C 15.8 5.8 13.4 3.6 11.6 4.8 C 8.6 6.8 5.2 10.2 3.2 12.4 C 2.1 13.6 2.2 15.4 3.4 16.5 C 5.8 18.6 9 21.4 11.8 23.2 C 13.6 24.4 16 22.1 14.6 20.4 C 13.8 19.4 12.6 18.2 11.5 17 C 14.2 17.2 18.8 17.4 23.6 16.6 C 26 16.2 26 11.4 23.5 11.2 Z" />
            <path fill="#FFFFFF" d="M 23 12.8 C 17.5 12.4 12 13 8.8 13.1 C 10.4 11.2 12 9.4 13.1 7.9 C 13.7 7.1 12.6 6 11.8 6.6 C 9.2 8.4 6.2 11.4 4.6 13.4 C 4 14.1 4.1 14.9 4.7 15.4 C 6.8 17.3 9.6 19.7 12 21.3 C 12.8 21.9 13.9 20.8 13.2 20 C 12.1 18.6 10.5 17 8.9 15.4 C 12.2 15.6 17.6 15.8 23 15 C 24.3 14.8 24.3 12.9 23 12.8 Z" />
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
          viewBox="0 0 340 76"
          aria-hidden="true"
        >
          <path className="fs-sec-fill" d="M 40 9 C 102 7 236 7.5 299 9 C 319 9.5 331 21 331 38 C 331 55 318 67 298 67.2 C 236 68.5 102 68 41 67 C 21 66.5 9 54.5 9 38 C 9 21.5 21 9.5 40 9 Z" />
          <g className="fs-ink-frame fs-ink-f1">
            <path className="fs-ink-path" fillRule="evenodd" d="M 40 7.2 C 103 6.2 237 4.8 300 5.6 C 321.5 6 334.4 19.2 334.2 38 C 334 55.8 321 68.4 299 68.8 C 236 69.6 104 70.6 40 70.8 C 18 71 5.6 56.6 5.8 38 C 6 20 18.5 7.6 40 7.2 Z M 41 9.4 C 22.4 9.8 10.8 22.2 11 38 C 11.2 53.6 24 64.4 42 64.8 C 104 65.8 236 66.6 298 65.8 C 316.8 65.5 328.4 53.5 328.6 38 C 328.8 22.8 317 11.6 298.5 11.4 C 236 10.6 103 8.8 41 9.4 Z" />
            <path className="fs-ink-path" d="M 45 72.8 C 33 73 22 70.6 14 64.8 C 12.8 64 14.2 62.6 15.4 63.4 C 23 68.4 33.5 70.8 45 71 C 46.4 71 46.4 72.8 45 72.8 Z" />
          </g>
          <g className="fs-ink-frame fs-ink-f2">
            <path className="fs-ink-path" fillRule="evenodd" d="M 39.4 6.8 C 102.5 6 236.5 5.2 299.5 6 C 321 6.4 334.8 19.6 334.5 38.4 C 334.2 56.2 320.5 68.8 298.5 69.2 C 235.5 69.8 103.5 70.2 39.5 70.4 C 17.5 70.6 5.2 56.2 5.5 37.6 C 5.8 19.6 18 7.2 39.4 6.8 Z M 40.6 9.8 C 22 10.2 11.2 22.6 11.4 38.2 C 11.6 53.2 24.4 64 42.4 64.4 C 104.5 65.4 235.5 66.2 297.6 65.4 C 316.4 65 328 53 328.2 37.8 C 328.4 22.4 316.6 11.2 298 11 C 235.5 10.2 102.5 9.2 40.6 9.8 Z" />
            <path className="fs-ink-path" d="M 295 3.6 C 307 3.4 317.8 5.8 325.6 11.6 C 326.8 12.5 325.4 13.9 324.2 13 C 316.8 8 306.5 5.6 295 5.4 C 293.6 5.4 293.6 3.6 295 3.6 Z" />
          </g>
          <g className="fs-ink-frame fs-ink-f3">
            <path className="fs-ink-path" fillRule="evenodd" d="M 40.5 7.6 C 103.5 6.6 237.5 5 300.5 5.8 C 322 6.2 334 19 333.8 37.8 C 333.6 55.4 321.4 68.2 299.4 68.6 C 236.4 69.4 104.4 71 40.4 71.2 C 18.4 71.4 6 57 6.2 38.2 C 6.4 20.4 19 8 40.5 7.6 Z M 41.4 9.2 C 22.8 9.6 10.6 21.8 10.8 37.8 C 11 53.8 23.6 64.8 41.6 65.2 C 103.6 66.2 236.4 67 298.4 66.2 C 317.2 65.8 328.8 53.8 329 38.2 C 329.2 23 317.4 11.8 298.8 11.6 C 236.4 10.8 103.4 8.6 41.4 9.2 Z" />
            <path className="fs-ink-path" d="M 43 73 C 31 73.2 20.5 70.8 12.8 65.2 C 11.6 64.3 13 62.9 14.2 63.7 C 21.6 68.6 31.8 71 43 71.2 C 44.4 71.2 44.4 73 43 73 Z" />
          </g>
        </svg>
        <span className="fs-ink-content">
          <span
            style={{
              display: "inline-flex",
              flexDirection: "column",
              alignItems: "center",
              lineHeight: 1.2,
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
