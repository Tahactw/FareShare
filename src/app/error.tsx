"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

// Taha (2026-12-10): after creating a trip the app showed Next's default
// English "This page couldn't load". Root cause class: a new deployment
// landed while the phone held the previous bundle, so navigating fetched
// JS chunks that no longer exist (ChunkLoadError). Recover by reloading
// once automatically; other errors get an Arabic retry screen.
// If the chunk fails AGAIN inside the 30s window, the automatic reload is
// spent — the screen must stop promising «ثواني والصفحة هتتفتح لوحدها.»
// and show the honest copy + the retry button instead (no dead-end).
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const isChunkError =
    /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(
      `${error.name} ${error.message}`,
    );
  // True once a chunk error lands while an automatic reload already happened
  // inside the last 30s — i.e. the auto-reload is spent and nothing will
  // open the page by itself anymore. Read in the effect only (sessionStorage
  // does not exist during server rendering); defaults to false so the first
  // render keeps the "updating…" copy while the effect decides.
  const [reloadSuppressed, setReloadSuppressed] = useState(false);
  // Offline is its own honest state, not a generic failure: name it and
  // tell the student retrying works once the connection is back. Read in
  // an effect only (navigator does not exist during server rendering).
  const [isOffline, setIsOffline] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const sync = () => setIsOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  // Move focus to the heading once the error is final (not while an
  // automatic update reload is still pending) so keyboard/screen-reader
  // users land on the explanation instead of a stale focused control.
  useEffect(() => {
    if (!isChunkError || reloadSuppressed) headingRef.current?.focus();
  }, [isChunkError, reloadSuppressed]);

  useEffect(() => {
    if (!isChunkError) return;
    const key = "fareshare_chunk_reload_at";
    let last = 0;
    try {
      last = Number(window.sessionStorage.getItem(key) ?? 0);
    } catch {
      last = 0;
    }
    // A future/corrupt stored timestamp (clock corrected backwards
    // mid-session) makes the age negative or NaN, never > 30s, which
    // would suppress the one auto-reload for the whole session. Only a
    // real reload inside the last 30s spends it (mirror push.ts).
    const age = Date.now() - last;
    if (!Number.isFinite(last) || age < 0 || age > 30_000) {
      try {
        window.sessionStorage.setItem(key, String(Date.now()));
      } catch {
        // Storage unavailable — still reload; the throttle just won't persist.
      }
      window.location.reload();
    } else {
      setReloadSuppressed(true);
    }
  }, [isChunkError]);

  const autoUpdating = isChunkError && !reloadSuppressed;

  return (
    <main
      aria-labelledby="error-page-title"
      dir="rtl"
      className="flex min-h-[70svh] items-center justify-center px-5 text-[var(--fs-text)]"
    >
      <section
        aria-labelledby="error-page-title"
        aria-busy={autoUpdating || undefined}
        className="w-full max-w-[430px] rounded-3xl border border-[var(--fs-border)] bg-[var(--fs-surface)] p-7 text-center"
      >
        <div className="text-5xl" aria-hidden="true">⚠️</div>
        {/* Screen readers must hear the state change: auto-update is a
            status, a spent/failed load is an alert. */}
        <div
          role={autoUpdating ? "status" : "alert"}
          aria-live={autoUpdating ? "polite" : "assertive"}
        >
        <h1
          id="error-page-title"
          ref={headingRef}
          tabIndex={-1}
          className="mt-4 text-2xl font-black focus:outline-none"
        >
          {autoUpdating
            ? "بنحدّث التطبيق…"
            : isOffline
              ? "مافيش نت"
              : "حصلت مشكلة"}
        </h1>
        <p className="mt-2 text-sm font-bold leading-7 text-[var(--fs-text-muted)]">
          {autoUpdating
            ? "ثواني والصفحة هتتفتح لوحدها."
            : isOffline
              ? "شكلك مش متصل بالنت دلوقتي، فالصفحة ماتفتحتش. أول ما النت يرجع دوس «جرّب تاني»."
              : isChunkError
                ? "التحديث التلقائي اتعمل من شوية ولسه الصفحة مافتحتش. جرّب تاني، ولو المشكلة فضلت موجودة ارجع للرئيسية من تحت أو اقفل الصفحة وافتحها من الأول."
                : "الصفحة ماتفتحتش. اتأكد إن النت شغال وجرّب تاني، ولو المشكلة فضلت موجودة ارجع للرئيسية من تحت أو اقفل الصفحة وافتحها من الأول."}
        </p>
        </div>
        {/* Raw error.message is developer English (and can carry
            internal detail) — never show it to students. */}
        {error.digest ? (
          <p className="mt-3 text-xs font-bold text-[var(--fs-text-muted)]">
            كود المشكلة:{" "}
            <bdi dir="ltr" className="select-all">
              {error.digest}
            </bdi>{" "}
            — لو هتكلّم الدعم ابعته لهم زي ما هو.
          </p>
        ) : null}
        {(!isChunkError || reloadSuppressed) ? (
          <>
          <button
            type="button"
            aria-label={
              isChunkError
                ? "حدّث الصفحة من الأول"
                : "جرّب تحميل الصفحة تاني"
            }
            onClick={() => {
              // Suppressed chunk error: the auto-reload already fired inside
              // 30s and the chunk is still missing, so reset() only
              // re-renders the segment and re-throws on the same missing
              // chunk. A user-tapped hard reload fetches the fresh bundle.
              // Non-chunk errors keep reset() (in-place segment retry).
              if (isChunkError) {
                window.location.reload();
              } else {
                reset();
              }
            }}
            className="tap mt-6 min-h-[56px] w-full rounded-2xl bg-[var(--fs-brand)] px-5 py-3.5 text-lg font-black text-[var(--fs-on-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand-text)]"
          >
            جرّب تاني
          </button>
          <Link
            href="/"
            aria-label="ارجع للصفحة الرئيسية"
            className="tap mt-3 flex min-h-[52px] w-full items-center justify-center rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] px-5 py-3 font-extrabold text-[var(--fs-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand-text)]"
          >
            ارجع للرئيسية
          </Link>
          <Link
            href="/safety"
            aria-label="افتح صفحة الأمان والمساعدة"
            className="tap mt-1 flex min-h-[52px] w-full items-center justify-center rounded-2xl px-5 py-3 font-extrabold text-[var(--fs-brand-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand-text)]"
          >
            الأمان والمساعدة
          </Link>
          </>
        ) : null}
      </section>
    </main>
  );
}
