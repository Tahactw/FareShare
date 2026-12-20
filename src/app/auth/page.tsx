"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { safeInternalPath } from "@/lib/safe-redirect";
import AuthClient from "./AuthClient";

function AuthPageInner() {
  const searchParams = useSearchParams();
  const mode = searchParams.get("mode");
  const redirect = searchParams.get("redirect") ?? searchParams.get("next");
  const redirectTo = safeInternalPath(redirect);
  const errorCode = searchParams.get("error");
  const initialError =
    errorCode === "university_email"
      ? "لازم تسجل بإيميل الجامعة \u2066@hu.edu.eg\u2069. اختار حساب الجامعة على Google وجرّب تاني، أو سجّل بالإيميل وكلمة السر تحت."
      : errorCode === "google_cancelled"
        ? "تسجيل Google اتلغى. تقدر تحاول تاني أو تسجّل بالإيميل وكلمة السر."
        : errorCode === "google_failed"
          ? "تسجيل Google ما كمّلش. جرّب تاني، ولو اتكررت سجّل بالإيميل وكلمة السر."
          : errorCode === "push_release_failed"
            ? "خرجت من حسابك، بس مش قدرنا نتأكد إن إشعارات الجهاز ده اتفصلت. لو لسه بتوصلك إشعارات من الحساب القديم، اقفل إشعارات الموقع من إعدادات المتصفح."
            : null;
  const initialMode = mode === "signup" ? "signup" : "signin";
  return (
    // Keyed by the URL-driven identity (mode + error code): same-route
    // client navigation between /auth variants (landing signup vs
    // header signin, callback ?error=..., back/forward) reuses the
    // component instance, and AuthClient seeds mode/error from these
    // props via useState, so without a remount the form contradicts
    // the URL — signup form under ?mode=signin, a google_failed error
    // that never shows, or a stale error that never clears — while
    // redirectTo (a live prop) silently updates. Redirect-only
    // changes keep typed input; the internal signin/signup toggle
    // uses setMode, not the URL, so it is unaffected. Same class as
    // the trip-pages (#1470) and matches (#1476) keyed remounts.
    <AuthClient
      key={`${initialMode}|${errorCode ?? ""}`}
      initialMode={initialMode}
      redirectTo={redirectTo}
      initialError={initialError}
    />
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <main className="mx-auto w-full max-w-[460px] bg-[var(--fs-bg)] px-5 pt-8" role="status" aria-label="بنجهّز صفحة الدخول">
          <div className="space-y-4" aria-hidden="true">
            <div className="fs-skeleton h-6 w-36" />
            <div className="fs-skeleton h-9 w-3/4" />
            <div className="fs-skeleton h-14 w-full" />
            <div className="fs-skeleton h-14 w-full" />
            <div className="fs-skeleton h-14 w-full" />
          </div>
        </main>
      }
    >
      <AuthPageInner />
    </Suspense>
  );
}
