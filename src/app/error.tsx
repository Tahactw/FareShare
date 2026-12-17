"use client";

import { useEffect, useState } from "react";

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

  return (
    <main
      dir="rtl"
      className="flex min-h-[70svh] items-center justify-center px-5 text-[#F2F6F7]"
    >
      <section className="w-full max-w-[430px] rounded-3xl border border-[#2F3F44] bg-[#1A2326] p-7 text-center">
        <div className="text-5xl" aria-hidden="true">⚠️</div>
        {/* Screen readers must hear the state change: auto-update is a
            status, a spent/failed load is an alert. */}
        <div
          role={isChunkError && !reloadSuppressed ? "status" : "alert"}
          aria-live={isChunkError && !reloadSuppressed ? "polite" : "assertive"}
        >
        <h1 className="mt-4 text-2xl font-black">
          {isChunkError && !reloadSuppressed ? "بنحدّث التطبيق…" : "حصلت مشكلة"}
        </h1>
        <p className="mt-2 text-sm font-bold leading-7 text-[#9BAEB3]">
          {isChunkError && !reloadSuppressed
            ? "ثواني والصفحة هتتفتح لوحدها."
            : isChunkError
              ? "التحديث التلقائي اتعمل من شوية ولسه الصفحة مافتحتش. جرّب تاني، ولو المشكلة فضلت موجودة اقفل الصفحة وافتحها من الأول."
              : "الصفحة ماتفتحتش. اتأكد إن النت شغال وجرّب تاني، ولو المشكلة فضلت موجودة اقفل الصفحة وافتحها من الأول."}
        </p>
        </div>
        {/* Raw error.message is developer English (and can carry
            internal detail) — never show it to students. */}
        {error.digest ? (
          <p className="mt-3 text-xs font-bold text-[#9BAEB3]">
            كود المشكلة: <span dir="ltr">{error.digest}</span>
          </p>
        ) : null}
        {(!isChunkError || reloadSuppressed) ? (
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
            className="tap mt-6 min-h-[56px] w-full rounded-2xl bg-[#FF9605] px-5 py-3.5 text-lg font-black text-[#171717]"
          >
            جرّب تاني
          </button>
        ) : null}
      </section>
    </main>
  );
}
