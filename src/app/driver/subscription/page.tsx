"use client";

import Link from "next/link";
import { BadgeCheck, Car, MapPin, RotateCcw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import DriverSubscriptionCard from "@/components/DriverSubscriptionCard";
import { getDb, getLiveSessionUserId, isBackendConfigured } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import {
  loadDriverEligibility,
  type DriverEligibility,
} from "@/lib/driver-eligibility";

/**
 * «الاشتراك» — the driver's subscription page (Taha, 2026-12-15:
 * «بدل صفحة أرباحي... ضيف سبسكريبشن... ممكن يلغي في أي وقت، يشوف
 * السبسكريبشن»). Replaces the earnings page: with no commission and
 * cash paid directly by riders, there is nothing to tally — the only
 * money between the driver and FareShare is the monthly subscription.
 */
export default function DriverSubscriptionPage() {
  // Preview (backend unconfigured only) seeds the verified-driver
  // state so the driver-active card — InstaPay + copy + receipt +
  // days remaining — is what design review screenshots. A configured
  // backend never takes this path.
  const isPreview = !isBackendConfigured();
  const [userId, setUserId] = useState<string | null>(
    isPreview ? "preview-driver" : null,
  );
  const [driverStatus, setDriverStatus] = useState<string | null>(
    isPreview ? "verified" : null,
  );
  const [statusLoadFailed, setStatusLoadFailed] = useState(false);
  // Publishability (student + verified car): driver_status alone
  // must not open the pay prompt (Gemini 2026-12-17).
  const [eligibility, setEligibility] = useState<DriverEligibility | null>(
    isPreview ? { studentVerified: true, vehicleStatus: "verified" } : null,
  );
  const [loading, setLoading] = useState(!isPreview);
  const loadSeqRef = useRef(0);
  const refreshInFlightRef = useRef(false);

  const load = useCallback(async (silent = false) => {
    if (!isBackendConfigured()) return; // preview seed above
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    const id = await getLiveSessionUserId();
    if (stale()) return;
    setUserId(id);
    const db = getDb();
    if (!db && isBackendConfigured() && !silent && !stale()) {
      // Configured backend whose client failed to initialize: the
      // session read above also returns null, so without this a
      // signed-in verified driver falls through to the guest sign-in
      // gate and their subscription/cancel actions vanish. That is a
      // load failure, not a guest — show the status error card below.
      // Only a truly unconfigured backend is preview (guest gate
      // unchanged), and a silent refresh keeps the current screen,
      // matching the query-failure path below.
      setStatusLoadFailed(true);
    }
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
          // A silent refresh hiccup must not flip a driver who is
          // already on screen (verified card / explainer) to the
          // error card; the next poll/focus retries.
          if (!silent) setStatusLoadFailed(true);
        } else {
          setStatusLoadFailed(false);
          setDriverStatus(
            (data as { driver_status?: string } | null)?.driver_status ?? "",
          );
        }
        const elig = await loadDriverEligibility(db, id);
        if (!stale() && elig) setEligibility(elig);
      }
    }
    if (!stale()) setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The driver_status gate must not stay stale while this page is
  // open: a pending driver approved by admin stayed on the
  // pre-verification explainer, and a revoked driver kept the
  // subscription card, until a manual reload (the card itself
  // already refreshes its subscription rows). Mirror profile:
  // silent refresh on focus/visibility return in any state, plus a
  // 10s visible-tab poll only while verification is actually pending
  // (pending_review) or the status read failed — not_driver/rejected
  // are terminal here and must not poll forever; focus return still
  // catches a registration/approval done in another tab. load()
  // never sets loading=true and is seq-guarded, so this never
  // flashes the skeleton.
  const awaitingVerification =
    !loading &&
    userId !== null &&
    (statusLoadFailed ||
      driverStatus === "pending_review" ||
      (driverStatus === "verified" &&
        (eligibility === null ||
          !(eligibility.studentVerified &&
            eligibility.vehicleStatus === "verified"))));
  useEffect(() => {
    if (loading || userId === null) return;
    const refreshSilently = () => {
      if (refreshInFlightRef.current || document.visibilityState !== "visible")
        return;
      refreshInFlightRef.current = true;
      void load(true).finally(() => {
        refreshInFlightRef.current = false;
      });
    };
    const intervalId = awaitingVerification
      ? window.setInterval(refreshSilently, 10_000)
      : undefined;
    const refreshOnReturn = () => {
      if (document.visibilityState === "visible") refreshSilently();
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      if (intervalId !== undefined) window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, [awaitingVerification, load, loading, userId]);

  // Cross-tab sign-out / account switch: clear the previous driver's
  // identity + status immediately (their subscription card, refund
  // InstaPay and cancel/proof actions must not stay on screen), then
  // reload as the live user (vehicles/admin pattern).
  useAuthIdentityInvalidation(() => {
    if (isPreview) return;
    loadSeqRef.current += 1;
    setUserId(null);
    setDriverStatus(null);
    setEligibility(null);
    setStatusLoadFailed(false);
    setLoading(true);
    void load();
  });

  return (
    <main dir="rtl" lang="ar" aria-labelledby="driver-subscription-heading" className="min-h-screen bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]">
      <div className="mx-auto flex w-full max-w-[430px] flex-col gap-2.5 px-4 pb-28 pt-2">
        <header className="fs-rise px-1">
          <span className="fs-eyebrow">فير شير للسائقين</span>
          <h1 id="driver-subscription-heading" className="mt-1 text-[22px] font-bold leading-[1.25] text-[var(--fs-text)]">
            غطّي بنزينك من مشاوير الجامعة
          </h1>
          <p className="mt-1 max-w-[330px] text-sm leading-5 text-[var(--fs-text-muted)]">
            اشتراك ثابت للشهر الميلادي و٠٪ عمولة — كل الأجرة كاش من الركاب.
          </p>
        </header>

        {loading ? (
          <div role="status" aria-busy="true" aria-label="بنحمّل اشتراكك" className="space-y-3">
            <div aria-hidden="true" className="fs-skel h-44 rounded-[20px]" />
            <div aria-hidden="true" className="fs-skel h-28 rounded-[20px]" />
          </div>
        ) : (driverStatus === "verified" ||
            driverStatus === "suspended" ||
            driverStatus === "rejected") &&
          userId ? (
          <DriverSubscriptionCard
            userId={userId}
            eligibility={eligibility}
            driverStatus={driverStatus}
          />
        ) : statusLoadFailed || (driverStatus === "verified" && !userId) ? (
          <section className="fs-card rounded-[20px] p-5" aria-labelledby="status-error-title">
            <h2 id="status-error-title" className="text-[16px] font-bold">
              مقدرناش نحمّل حالة توثيقك
            </h2>
            <p role="alert" className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
              اتأكد من النت وحاول تاني، ولو المشكلة فضلت سجّل دخول
              تاني — دي مشكلة في تحميل حالة التوثيق بس، واشتراكك
              زي ما هو.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void load()}
                className="tap flex min-h-[48px] items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-5 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
              >
                حاول تاني
              </button>
              <Link
                href="/auth?mode=signin&redirect=/driver/subscription"
                className="tap flex min-h-[48px] items-center justify-center rounded-2xl border border-[var(--fs-border)] px-5 font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
              >
                سجّل دخول تاني
              </Link>
            </div>
          </section>
        ) : (
          <section className="fs-card rounded-[20px] p-4 pb-6" aria-labelledby="plan-title">
            <div className="flex items-center justify-between gap-3">
              <h2 id="plan-title" className="flex flex-wrap items-center gap-2 text-[16px] font-bold leading-6">
                اشتراك السائق
                <span className="inline-flex shrink-0 items-center rounded-full border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-2.5 py-1 text-[12px] font-black leading-none text-[var(--fs-success-text)]">٠٪ عمولة</span>
              </h2>
              <p className="flex shrink-0 items-center gap-1.5">
                <span className="sr-only">٢٠٠ جنيه في الشهر الميلادي</span>
                <span aria-hidden="true" className="text-[32px] font-bold leading-none tabular-nums text-[var(--fs-brand-text)]">٢٠٠</span>
                <span aria-hidden="true" className="text-[12px] font-semibold leading-none text-[var(--fs-text-muted)]">جنيه / الشهر الميلادي</span>
              </p>
            </div>
            <ul className="mt-2.5 space-y-2 text-sm leading-5 text-[var(--fs-text-muted)]">
              <li className="flex items-start gap-3">
                <span className="fs-icon-tile !h-8 !w-8 !rounded-[10px]">
                  <Car className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                </span>
                <span>بعد التفعيل، انشر رحلات بعربيتك وقت ما تكون طالع من الجامعة.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="fs-icon-tile !h-8 !w-8 !rounded-[10px]">
                  <MapPin className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                </span>
                <span>رحلتك المنشورة بتظهر للطلبة كرحلة سائق، وسعر الكرسي باين قبل الانضمام.</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="fs-icon-tile !h-8 !w-8 !rounded-[10px]">
                  <BadgeCheck className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
                </span>
                <span>تتبّع مباشر لما تفعّله أثناء المشوار، بيشوفه أعضاء الرحلة بس.</span>
              </li>
            </ul>
            <p className="mt-3 rounded-xl border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-3 py-2 text-center text-[12.5px] font-bold leading-5 text-[var(--fs-success-text)] tabular-nums">
              مثال لو عربيتك تشيل ٣ ركاب: ٣ × ٤٠ ج (سعر كرسي تختاره إنت) = ١٢٠ ج في المشوار الكامل — اشتراك الشهر بيتغطى من مشوارين كاملين
            </p>
            <Link
              href={
                !userId
                  ? "/auth?mode=signin&redirect=/driver/subscription"
                  : "/driver/vehicles"
              }
              className="tap mt-3 flex h-[52px] items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              {!userId
                ? "سجّل دخول عشان تكمّل"
                : driverStatus === "pending_review"
                  ? "تابع حالة توثيقك كسائق"
                  : "سجّل كسائق"}
            </Link>
            <p className="mt-3 flex items-start gap-2.5 rounded-2xl border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-3.5 py-3 text-[13px] font-bold leading-5 text-[var(--fs-success-text)]">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              <span>
                ضمان الاسترداد: بعد التفعيل تقدر تلغي في أي وقت من
                الصفحة دي، والإدارة ترجّع لك يدويًا — فممكن ياخد وقت —
                على رقم إنستاباي اللي تكتبه،
                قيمة الأيام الباقية بما فيها يوم الإلغاء نفسه
                (٢٠٠ × الأيام الباقية ÷ أيام الشهر)، ولو دافع الشهر
                الجاي مقدمًا بيرجع كامل. الاشتراك من جديد بيفتح بعد
                ما الاسترداد يخلص.
              </span>
            </p>
          </section>
        )}

        {/* 3-step activation (Gemini strong round 4) — one card, no
            repeated pitch. Verified drivers see their live card above. */}
        {!loading &&
        !statusLoadFailed &&
        driverStatus !== "verified" &&
        driverStatus !== "suspended" &&
        driverStatus !== "rejected" ? (
          <section className="fs-card rounded-[20px] p-4" aria-labelledby="activation-title">
            <h2 id="activation-title" className="text-[16px] font-bold">
              التفعيل في ٣ خطوات
            </h2>
            <ol className="mt-2.5 space-y-2.5">
              {[
                {
                  title: "وثّق عربيتك",
                  text: "لازم حسابك كطالب يكون موثّق، وعربيتك موثّقة كمان: سجّل عربيتك وارفع رخصة القيادة ورخصة العربية، والإدارة بتراجعهم يدويًا — والدفع بيفتح بعد التوثيقين دول.",
                },
                {
                  title: "ادفع وارفع الإيصال",
                  text: "بعد ما التوثيق يخلص، حوّل ٢٠٠ جنيه إنستاباي وارفع صورة الإيصال من الصفحة دي. الإدارة بتراجع الإيصال: لو اتأكد، اشتراكك بيغطي الشهر الميلادي اللي رفعت فيه الإيصال لآخره (مش ٣٠ يوم من الدفع)، فلو دفعت آخر الشهر هيغطي باقيه بنفس الـ٢٠٠ جنيه — فالأفضل تدفع بدري في الشهر. ولو الإيصال ما اتقبلش هيبان لك السبب وتقدر ترفع إثبات أوضح. مفيش تجديد تلقائي — ولو اشتراكك شغال، تجديد الشهر الجاي بيفتح في آخر ١٠ أيام قبل ما يخلص.",
                },
                {
                  title: "انشر واكسب",
                  text: "انشر رحلتك من الجامعة، والأجرة كاش من الركاب وكلها ليك من غير أي نسبة.",
                },
              ].map((step, index) => (
                <li key={step.title} className="flex items-start gap-3">
                  <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--fs-orange-soft)] text-[13px] font-black tabular-nums text-[var(--fs-brand-text)]">
                    {["١", "٢", "٣"][index]}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-bold leading-5">{step.title}</span>
                    <span className="mt-0.5 block text-[12.5px] leading-5 text-[var(--fs-text-muted)]">
                      {step.text}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-2.5 flex items-start gap-2 border-t border-[var(--fs-border-subtle)] pt-2.5 text-[12px] font-semibold leading-5 text-[var(--fs-text-muted)]">
              <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              من لحظة طلب الإلغاء مش هتقدر تنزّل رحلات سائق جديدة، ورحلتك اللي اتنشرت خلاص بتفضل زي ما هي.
            </p>
          </section>
        ) : null}
      </div>
    </main>
  );
}
