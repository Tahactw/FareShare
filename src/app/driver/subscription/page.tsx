"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import DriverSubscriptionCard from "@/components/DriverSubscriptionCard";
import { getDb, getLiveSessionUserId } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";

/**
 * «الاشتراك» — the driver's subscription page (Taha, 2026-12-15:
 * «بدل صفحة أرباحي... ضيف سبسكريبشن... ممكن يلغي في أي وقت، يشوف
 * السبسكريبشن»). Replaces the earnings page: with no commission and
 * cash paid directly by riders, there is nothing to tally — the only
 * money between the driver and FareShare is the monthly subscription.
 */
export default function DriverSubscriptionPage() {
  const [userId, setUserId] = useState<string | null>(null);
  const [driverStatus, setDriverStatus] = useState<string | null>(null);
  const [statusLoadFailed, setStatusLoadFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    const id = await getLiveSessionUserId();
    if (stale()) return;
    setUserId(id);
    const db = getDb();
    if (id && db) {
      const { data, error } = await db
        .from("user_profiles")
        .select("driver_status")
        .eq("user_id", id)
        .maybeSingle();
      if (!stale()) {
        // A failed read is not «not verified»: showing the signup gate
        // to an already-verified driver hides their subscription.
        if (error) {
          setStatusLoadFailed(true);
        } else {
          setDriverStatus(
            (data as { driver_status?: string } | null)?.driver_status ?? "",
          );
        }
      }
    }
    if (!stale()) setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Cross-tab sign-out / account switch: clear the previous driver's
  // identity + status immediately (their subscription card, refund
  // InstaPay and cancel/proof actions must not stay on screen), then
  // reload as the live user (vehicles/admin pattern).
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    setUserId(null);
    setDriverStatus(null);
    setStatusLoadFailed(false);
    setLoading(true);
    void load();
  });

  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-[#12181A] text-[15px] leading-relaxed text-[#F2F6F7]">
      <div className="mx-auto flex max-w-[430px] flex-col gap-4 px-4 pb-10 pt-6">
        <header className="fs-hero fs-rise">
          <p className="fs-eyebrow">فير شير للسائقين</p>
          <h1 className="fs-page-title mt-1.5">الاشتراك</h1>
          <p className="fs-page-sub mt-1.5 max-w-[300px]">
            اشتراكك الشهري وحالته، وتقدر تلغي في أي وقت ويرجع لك باقي
            الشهر على إنستاباي.
          </p>
        </header>

        {loading ? (
          <div aria-busy="true" aria-label="بنحمّل اشتراكك" className="space-y-4">
            <div className="fs-skel h-44" />
            <div className="fs-skel h-28" />
          </div>
        ) : !userId ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <h2 className="text-lg font-extrabold text-[#F2F6F7]">
              محتاجين تسجيل الدخول
            </h2>
            <p className="mt-2 text-[#9BAEB3]">
              سجّل دخولك عشان تشوف اشتراكك كسائق.
            </p>
            <Link
              href="/auth?mode=signin&redirect=/driver/subscription"
              className="tap mt-4 block min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : statusLoadFailed ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <h2 className="text-lg font-extrabold text-[#F2F6F7]">
              مقدرناش نحمّل حالة توثيقك
            </h2>
            <p className="mt-2 leading-7 text-[#9BAEB3]">
              اتأكد من النت وحدّث الصفحة — اشتراكك وحالته زي ما هم، دي
              مشكلة تحميل بس.
            </p>
          </section>
        ) : driverStatus === "verified" ? (
          <DriverSubscriptionCard userId={userId} />
        ) : (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <h2 className="text-lg font-extrabold text-[#F2F6F7]">
              الاشتراك بيبدأ بعد توثيقك كسائق
            </h2>
            <p className="mt-2 leading-7 text-[#9BAEB3]">
              لو عندك عربية وعايز تكسب: سجّل عربيتك وارفع رخصة القيادة
              ورخصة العربية، وبعد موافقة الإدارة هتدفع اشتراك ٢٠٠ جنيه
              كل شهر وتنزّل رحلاتك. الأجرة كلها ليك، بتاخدها كاش من
              الركاب لما توصلهم — ما فيش نسبة.
            </p>
            <Link
              href="/driver/vehicles"
              className="tap mt-4 block min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              سجّل كسائق
            </Link>
          </section>
        )}
      </div>
    </main>
  );
}
