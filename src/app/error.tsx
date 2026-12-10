"use client";

import { useEffect } from "react";

// Taha (2026-12-10): after creating a trip the app showed Next's default
// English "This page couldn't load". Root cause class: a new deployment
// landed while the phone held the previous bundle, so navigating fetched
// JS chunks that no longer exist (ChunkLoadError). Recover by reloading
// once automatically; other errors get an Arabic retry screen.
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

  useEffect(() => {
    if (!isChunkError) return;
    const key = "fareshare_chunk_reload_at";
    const last = Number(window.sessionStorage.getItem(key) ?? 0);
    if (Date.now() - last > 30_000) {
      window.sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
  }, [isChunkError]);

  return (
    <main
      dir="rtl"
      className="flex min-h-[70svh] items-center justify-center px-5 text-[#F2F6F7]"
    >
      <section className="w-full max-w-[430px] rounded-3xl border border-[#2F3F44] bg-[#1A2326] p-7 text-center">
        <div className="text-5xl" aria-hidden="true">⚠️</div>
        <h1 className="mt-4 text-2xl font-black">
          {isChunkError ? "بنحدّث التطبيق…" : "حصلت مشكلة"}
        </h1>
        <p className="mt-2 text-sm font-bold leading-7 text-[#9BAEB3]">
          {isChunkError
            ? "ثواني والصفحة هتتفتح لوحدها."
            : "الصفحة ماتفتحتش. جرّب تاني، ولو المشكلة فضلت موجودة اقفل التبويب وافتحه من الأول."}
        </p>
        {!isChunkError && error.message ? (
          <p dir="ltr" className="mt-3 break-words text-[11px] font-semibold text-[#9BAEB3]">
            {error.message}
          </p>
        ) : null}
        {!isChunkError ? (
          <button
            type="button"
            onClick={reset}
            className="tap mt-6 min-h-[56px] w-full rounded-2xl bg-[#FF9605] px-5 py-3.5 text-lg font-black text-[#171717]"
          >
            جرّب تاني
          </button>
        ) : null}
      </section>
    </main>
  );
}
