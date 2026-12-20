"use client";

import { useEffect, useRef } from "react";

// #1129: error.tsx only catches errors below the root layout. An error
// thrown inside the root layout itself (providers, theme, global extras)
// used to fall through to Next.js's default English error page —
// unbranded and a dead end for students. This screen replaces it.
//
// Self-contained on purpose: it renders its own <html>/<body> (Next.js
// requirement for global-error) and imports nothing from the app — no
// providers, no components, no globals.css — because any of those could
// be what just threw. Styles are inline critical CSS using the same
// token values as globals.css / lib/theme.ts (dark bg #12181A, surface
// #1A2326, brand #FF9605; light bg #F6F4EF, surface #FFFFFF). The stored
// theme is read defensively: corrupt/absent storage falls back to the
// device scheme, then dark. No error internals or digest are shown.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("fareshare-theme");if(t!=="dark"&&t!=="light"){t=window.matchMedia("(prefers-color-scheme: light)").matches?"light":"dark";}document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t;}catch(e){document.documentElement.dataset.theme="dark";}})();`;

const CRITICAL_CSS = `
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:#12181A;color:#F2F6F7;font-family:"IBM Plex Sans Arabic",system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans Arabic",Tahoma,Arial,sans-serif;-webkit-text-size-adjust:100%}
.fs-ge-main{min-height:100svh;display:flex;align-items:center;justify-content:center;padding:20px}
.fs-ge-card{width:100%;max-width:430px;background:#1A2326;border:1px solid #2F3F44;border-radius:20px;padding:28px;text-align:center}
.fs-ge-brand{font-size:15px;font-weight:700;color:#FFB03A;margin:0}
.fs-ge-icon{font-size:48px;line-height:1.2;margin-top:12px}
.fs-ge-title{font-size:24px;font-weight:700;margin:16px 0 0}
.fs-ge-title:focus{outline:none}
.fs-ge-body{font-size:14px;font-weight:600;line-height:1.9;color:#9BAEB3;margin:8px 0 0}
.fs-ge-primary{display:block;width:100%;min-height:56px;margin-top:24px;padding:14px 20px;border:0;border-radius:16px;background:#FF9605;color:#121719;font:inherit;font-size:18px;font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent}
.fs-ge-secondary{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;margin-top:12px;padding:12px 20px;border:1px solid #2F3F44;border-radius:16px;background:#1A2326;color:#F2F6F7;font-size:16px;font-weight:600;text-decoration:none;-webkit-tap-highlight-color:transparent}
.fs-ge-primary:focus-visible,.fs-ge-secondary:focus-visible{outline:3px solid color-mix(in srgb,#FF9605 75%,transparent);outline-offset:2px}
html[data-theme="light"] body{background:#F6F4EF;color:#121719}
html[data-theme="light"] .fs-ge-card{background:#FFFFFF;border-color:#E3DFD7}
html[data-theme="light"] .fs-ge-brand{color:#B25E00}
html[data-theme="light"] .fs-ge-body{color:#5A666B}
html[data-theme="light"] .fs-ge-secondary{background:#FFFFFF;border-color:#E3DFD7;color:#121719}
`;

export default function GlobalError({
  retry,
  reset,
}: {
  error: Error & { digest?: string };
  // Next 16 passes `retry`; older versions passed `reset`. Accept both
  // so the fallback never depends on one prop name.
  retry?: () => void;
  reset?: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Land keyboard/screen-reader users on the explanation, not on a stale
  // focused control from the crashed layout.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <title>فير شير | حصلت مشكلة</title>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{CRITICAL_CSS}</style>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <main className="fs-ge-main" aria-labelledby="global-error-title">
          <section className="fs-ge-card" aria-labelledby="global-error-title">
            <p className="fs-ge-brand">فير شير</p>
            <div className="fs-ge-icon" aria-hidden="true">
              ⚠️
            </div>
            <div role="alert">
              <h1
                id="global-error-title"
                ref={headingRef}
                tabIndex={-1}
                className="fs-ge-title"
              >
                حصلت مشكلة
              </h1>
              <p className="fs-ge-body">
                التطبيق وقف فجأة ومقدرناش نكمّل الصفحة دي. حدّث الصفحة
                وجرّب تاني، ولو المشكلة فضلت موجودة ارجع
                للرئيسية أو اقفل الصفحة وافتحها من الأول.
              </p>
            </div>
            <button
              type="button"
              className="fs-ge-primary"
              aria-label="حدّث الصفحة من الأول"
              onClick={() => {
                // The root layout itself threw, so reset() would only
                // re-render the same broken tree. A full reload fetches
                // a fresh bundle; fall back to reset() if reload is
                // somehow unavailable.
                try {
                  window.location.reload();
                } catch {
                  (retry ?? reset)?.();
                }
              }}
            >
              حدّث الصفحة
            </button>
            {/* Plain anchor, not next/link: client navigation depends on
                the router/layout tree that just crashed. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- root layout crashed; next/link depends on it */}
            <a
              href="/"
              className="fs-ge-secondary"
              aria-label="ارجع للصفحة الرئيسية"
            >
              ارجع للرئيسية
            </a>
          </section>
        </main>
      </body>
    </html>
  );
}
