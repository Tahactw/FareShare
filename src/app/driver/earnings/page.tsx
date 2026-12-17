"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * The «أرباحي» page was removed (Taha, 2026-12-15): with no commission
 * and fares paid in cash directly by riders, there is nothing to
 * tally. Old links land on the subscription page instead.
 */
export default function DriverEarningsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/driver/subscription");
  }, [router]);

  return (
    <main
      dir="rtl"
      lang="ar"
      aria-labelledby="driver-earnings-redirect-status"
      className="flex min-h-screen items-center justify-center bg-[var(--fs-bg)] text-[var(--fs-text-muted)]"
    >
      <p id="driver-earnings-redirect-status" role="status">
        بنحوّلك لصفحة الاشتراك…{" "}
        <a href="/driver/subscription" className="inline-flex min-h-[44px] items-center px-1 font-bold text-[var(--fs-brand-text)] underline">
          لو ما اتحوّلتش دوس هنا
        </a>
      </p>
    </main>
  );
}
