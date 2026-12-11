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
  return (
    <AuthClient
      initialMode={mode === "signup" ? "signup" : "signin"}
      redirectTo={redirectTo}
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
