"use client";

import Link from "next/link";
import { BadgeCheck, Banknote, CalendarX2, Car, MapPin, RotateCcw, Wallet } from "lucide-react";
import { FsGuestGate } from "@/components/FsPolishC";
import { useCallback, useEffect, useRef, useState } from "react";
import DriverSubscriptionCard from "@/components/DriverSubscriptionCard";
import { getDb, getLiveSessionUserId, isBackendConfigured } from "@/lib/backend";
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
  const refreshInFlightRef = useRef(false);

  const load = useCallback(async (silent = false) => {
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
    (statusLoadFailed || driverStatus === "pending_review");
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
    loadSeqRef.current += 1;
    setUserId(null);
    setDriverStatus(null);
    setStatusLoadFailed(false);
    setLoading(true);
    void load();
  });

  return (
    <main dir="rtl" lang="ar" className="min-h-screen bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]">
      <div className="mx-auto flex w-full max-w-[430px] flex-col gap-6 px-4 pb-28 pt-6">
        <header className="fs-rise px-1">
          <span className="fs-eyebrow">فير شير للسائقين</span>
          <h1 className="mt-3 text-[26px] font-bold leading-[1.35] text-[var(--fs-text)]">اشتراك السائق</h1>
          <p className="mt-1.5 max-w-[320px] text-sm leading-6 text-[var(--fs-text-muted)]">
            ٢٠٠ جنيه/شهر تنشر بيهم رحلات بعربيتك وتكسب كاش — ١٠٠٪ ليك،
            من غير أي نسبة. وتلغي في أي وقت ويترجع لك الباقي على إنستاباي.
          </p>
        </header>

        {loading ? (
          <div aria-busy="true" aria-label="بنحمّل اشتراكك" className="space-y-3">
            <div className="fs-skel h-44 rounded-[20px]" />
            <div className="fs-skel h-28 rounded-[20px]" />
          </div>
        ) : !userId && !statusLoadFailed ? (
          <FsGuestGate
            icon={Wallet}
            title="سجّل دخول لإدارة اشتراكك"
            sub="اشتراك ثابت ٢٠٠ جنيه/شهر، انشر رحلات بعربيتك واكسب كاش — ١٠٠٪ ليك، من غير أي نسبة، والأجرة في جيبك من الركاب لما توصّلهم."
            ctaLabel="تسجيل الدخول للمتابعة"
            ctaHref="/auth?mode=signin&redirect=/driver/subscription"
          />
        ) : statusLoadFailed || (driverStatus === "verified" && !userId) ? (
          <section className="fs-card rounded-[20px] p-5">
            <h2 className="text-[16px] font-bold">
              مقدرناش نحمّل حالة توثيقك
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
              اتأكد من النت وحدّث الصفحة — اشتراكك وحالته زي ما هم، دي
              مشكلة تحميل بس.
            </p>
          </section>
        ) : driverStatus === "verified" && userId ? (
          <DriverSubscriptionCard userId={userId} />
        ) : (
          <section className="fs-card rounded-[20px] p-5">
            <h2 className="text-[16px] font-bold">
              الاشتراك بيبدأ بعد توثيقك كسائق
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
              لو عندك عربية وعايز تكسب: سجّل عربيتك وارفع رخصة القيادة
              ورخصة العربية، وبعد موافقة الإدارة اشترك بـ٢٠٠ جنيه/شهر
              وانشر رحلات بعربيتك واكسب كاش. ١٠٠٪ ليك — من غير أي نسبة،
              والأجرة بتاخدها كاش من الركاب لما توصلهم. وتقدر تلغي في أي
              وقت وتسترد باقي الشهر.
            </p>
            <Link
              href="/driver/vehicles"
              className="tap mt-4 flex h-[52px] items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
            >
              سجّل كسائق
            </Link>
          </section>
        )}

        {/* Explainer cards only before verification: for a verified
            driver they duplicated the subscription card (Gemini
            driver-polish round). Guests/unverified keep them so the
            page is never half void. */}
        {!loading && driverStatus !== "verified" ? (
          <>
        <section className="fs-card rounded-[20px] p-5" aria-labelledby="plan-title">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="plan-title" className="text-[16px] font-bold">
                اشتراك السائق الشهري
              </h2>
              <p className="mt-1 text-[12px] leading-5 text-[var(--fs-text-muted)]">
                ٢٠٠ جنيه/شهر وخلاص — انشر رحلات بعربيتك واكسب كاش، ١٠٠٪ ليك من غير أي نسبة.
              </p>
            </div>
            <p className="shrink-0 text-start leading-none">
              <span className="text-[32px] font-bold leading-none tabular-nums text-[var(--fs-brand-text)]">٢٠٠</span>{" "}
              <span className="text-[12px] font-medium text-[var(--fs-text-muted)]">
                جنيه / شهر
              </span>
            </p>
          </div>
          <ul className="mt-4 space-y-3 text-sm leading-6 text-[var(--fs-text-muted)]">
            <li className="flex items-start gap-3">
              <span className="fs-icon-tile !h-9 !w-9 !rounded-[10px]">
                <Car className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>
                انشر رحلات بعربيتك وقت ما تكون طالع من الجامعة واكسب كاش —
                ١٠٠٪ ليك، والأجرة من الركاب لما توصّلهم.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="fs-icon-tile !h-9 !w-9 !rounded-[10px]">
                <MapPin className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>
                رحلتك بتظهر على السونار كعربية سائق موثّق، والطلبة
                بيشوفوا سعر الكرسي قبل ما ينضموا.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="fs-icon-tile !h-9 !w-9 !rounded-[10px]">
                <BadgeCheck className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>
                تتبّع مباشر لرحلتك أثناء المشوار، بيشوفه أعضاء الرحلة بس.
              </span>
            </li>
          </ul>
        </section>

        <section className="fs-card rounded-[20px] p-5" aria-labelledby="cancel-title">
          <h2
            id="cancel-title"
            className="flex items-center gap-2 text-[16px] font-bold"
          >
            <RotateCcw className="h-5 w-5 text-[var(--fs-text-muted)]" strokeWidth={2} aria-hidden="true" />
            الإلغاء والاسترداد
          </h2>
          <ul className="mt-3 space-y-3 text-sm leading-6 text-[var(--fs-text-muted)]">
            <li className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-brand-text)]">
                <CalendarX2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>تقدر تلغي اشتراكك في أي وقت من الصفحة دي، من غير أسئلة.</span>
            </li>
            <li className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-brand-text)]">
                <Wallet className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>
                بيرجع لك باقي الشهر على إنستاباي، على قد الأيام الباقية
                بالظبط.
              </span>
            </li>
            <li className="flex items-start gap-3">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[var(--fs-brand-text)]">
                <Banknote className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>
                بعد ما الإلغاء يتأكد مش هتقدر تنزّل رحلات جديدة، وأي رحلة
                شغالة أو جروب مفتوح هيكمّل عادي لآخره.
              </span>
            </li>
          </ul>
        </section>
          </>
        ) : null}
      </div>
    </main>
  );
}
