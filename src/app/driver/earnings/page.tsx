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
      className="flex min-h-screen items-center justify-center bg-[#12181A] text-[#9BAEB3]"
    >
      <p>بنحوّلك لصفحة الاشتراك...</p>
    </main>
  );
}
