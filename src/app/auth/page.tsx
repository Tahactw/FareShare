"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import AuthClient from "./AuthClient";

function AuthPageInner() {
  const searchParams = useSearchParams();
  const mode = searchParams.get("mode");
  const redirect = searchParams.get("redirect");
  const redirectTo =
    redirect && redirect.startsWith("/") && !redirect.startsWith("//")
      ? redirect
      : null;
  const errorCode = searchParams.get("error");
  const initialError =
    errorCode === "university_email"
      ? "لازم تسجل بإيميل الجامعة hu.edu.eg. اختار حساب الجامعة على Google وجرّب تاني."
      : errorCode === "google_cancelled"
        ? "تسجيل Google اتلغى. تقدر تحاول تاني أو تسجّل بالإيميل وكلمة السر."
        : errorCode === "google_failed"
          ? "تسجيل Google ما كمّلش. جرّب تاني، ولو اتكررت سجّل بالإيميل وكلمة السر."
          : errorCode === "push_release_failed"
            ? "خرجت من حسابك، بس مش قدرنا نتأكد إن إشعارات الجهاز ده اتفصلت. لو لسه بتوصلك إشعارات من الحساب القديم، اقفل إشعارات الموقع من إعدادات المتصفح."
            : null;
  return (
    <AuthClient
      initialMode={mode === "signup" ? "signup" : "signin"}
      redirectTo={redirectTo}
      initialError={initialError}
    />
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={null}>
      <AuthPageInner />
    </Suspense>
  );
}
