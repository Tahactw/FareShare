"use client";

import { ArrowRight, PhoneCall, ShieldCheck, Siren } from "lucide-react";


import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { FormEvent } from "react";
import Link from "next/link";
import { getDb, getSessionUser, isBackendConfigured } from "@/lib/backend";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { FsLegalCrossNav } from "@/components/FsPolishC";
import { useToast } from "@/components/Toast";
import {
  capCodePoints,
  stripInvisibleControlsMultiline,
} from "@/lib/invisible-controls";

type ReportCategory =
  | "no_show"
  | "unsafe_driving"
  | "harassment"
  | "fare_dispute"
  | "vehicle_mismatch"
  | "data_request"
  | "other";

type ReportSeverity = "low" | "medium" | "high" | "critical";

const categoryOptions: Array<{ value: ReportCategory; label: string }> = [
  { value: "no_show", label: "محدش ظهر أو الرحلة ما تمتش" },
  { value: "unsafe_driving", label: "سواقة غير آمنة" },
  { value: "harassment", label: "تحرش أو إزعاج" },
  { value: "fare_dispute", label: "خلاف على الحساب" },
  { value: "vehicle_mismatch", label: "العربية مش مطابقة للبيانات" },
  { value: "data_request", label: "طلب حذف أو تصدير بياناتي" },
  { value: "other", label: "حاجة تانية" },
];

const severityOptions: Array<{ value: ReportSeverity; label: string }> = [
  { value: "low", label: "منخفضة" },
  { value: "medium", label: "متوسطة" },
  { value: "high", label: "عالية" },
  { value: "critical", label: "حرجة أو فيها خطر مباشر" },
];

// Only a canonical UUID can link a report to a trip. A malformed
// ?trip_id= (corrupted/truncated deep link) used to be stored verbatim:
// the summary query 22P02'd silently behind a false "linked" banner and
// the safety_reports insert (trip_id UUID) 22P02'd into the generic
// retry message, so every retry failed identically and the report was
// never recorded. Internal links (/trips/mine) are always canonical;
// anything else is treated as no linked trip and the report still
// sends, unlinked. A valid-but-deleted UUID keeps the existing
// WRITE_CONFLICT bogus-trip message on submit.
function validTripIdParam(value: string | null): string | null {
  return value &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
    ? value
    : null;
}

function SafetyPageInner() {
  const [ready, setReady] = useState(false);
  const [preview, setPreview] = useState(false);
  const [reporterId, setReporterId] = useState<string | null>(null);

  const [category, setCategory] = useState<ReportCategory>("no_show");
  const [severity, setSeverity] = useState<ReportSeverity>("medium");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const toast = useToast();
  const [tripId, setTripId] = useState<string | null>(null);
  const [tripSummary, setTripSummary] = useState<{
    destination_label: string | null;
    departure_window_start: string | null;
  } | null>(null);
  const [severityTouched, setSeverityTouched] = useState(false);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  // Identity epoch: bumped on cross-tab sign-out / account switch so an
  // in-flight submit (or loader) from the previous account cannot write
  // its success/error state into the new account's freshly cleared form.
  const epochRef = useRef(0);
  const loadSeqRef = useRef(0);
  // Synchronous submit lock: `submitting` state does not disable the
  // button until re-render, so a fast double-tap / double Enter used to
  // re-enter submitReport and insert duplicate safety_reports rows,
  // burning the reporter's 5/24h rate limit. The symbol token lets
  // identity invalidation drop the old account's lock without the old
  // handler releasing the new account's lock in its finally.
  const submitLockRef = useRef<symbol | null>(null);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    const db = getDb();

    // Preview only when no backend is configured at all. A configured
    // backend whose client failed to initialize (getDb() null) is an
    // outage, not preview: seeding a fake reporter then would silently
    // discard a real safety report behind a preview success message
    // (same gate as #323-#328).
    setPreview(db === null && !isBackendConfigured());
    const params = new URLSearchParams(window.location.search);
    // Round 13: /profile links here with ?type=data_request — preselect it.
    const typeParam = params.get("type");
    if (
      typeParam &&
      categoryOptions.some((option) => option.value === typeParam)
    ) {
      setCategory(typeParam as ReportCategory);
    }
    const linkedTrip = validTripIdParam(params.get("trip_id"));
    setTripId(linkedTrip);
    if (linkedTrip && db) {
      // Round 13: show which trip the report is linked to (RLS-gated read;
      // falls back to the generic note when the trip isn't readable).
      // Re-read on every identity load so the summary is always gated by
      // the live account's RLS, never the previous account's.
      try {
        const { data, error } = await db
          .from("trips")
          .select("destination_label,departure_window_start")
          .eq("id", linkedTrip)
          .single();
        if (!stale() && !error && data) setTripSummary(data);
      } catch {
        // RLS hides trips the user can't see; keep the generic note.
      }
    }
    if (stale()) return;
    // Session-strict: RLS requires reporter_id to equal the signed-in user.
    // A stored id goes stale on session expiry and used to leave the form
    // enabled for a dead identity whose insert RLS rejects with a generic
    // error. An expired session leaves reporterId null, which disables the
    // form and shows the existing sign-in banner.
    if (db === null) {
      if (isBackendConfigured()) {
        // Configured-but-init-failed: never seed the preview reporter.
        // Leave reporterId null (form stays disabled with the sign-in
        // banner) and surface the outage so the report is retried,
        // not swallowed as a preview report.
        if (!stale())
          setFormError(
            "مفيش اتصال بالسيرفر دلوقتي، فمش هنقدر نستلم بلاغك. جرّب تاني كمان شوية، ولو في خطر دلوقتي كلم الطوارئ ١٢٢.",
          );
        setReady(true);
        return;
      }
      setReporterId("preview-user");
      setReady(true);
      return;
    }
    try {
      const sessionUser = await getSessionUser();
      if (!stale()) setReporterId(sessionUser?.id ?? null);
    } catch {
      if (!stale())
        setFormError("مقدرناش نتأكد من جلستك. حدّث الصفحة وجرّب تاني.");
    } finally {
      if (!stale()) setReady(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Silent session refresh on return to the tab: reporterId and the
  // linked-trip summary were read once on mount, so a session that
  // expires (or a trip that stops being readable) while the page stays
  // open left the form enabled for a dead identity and the stale trip
  // summary on screen until submit failed generically. Re-check only
  // the session + trip summary on focus / visibility return — never
  // the typed report, category, or severity, and never while a submit
  // is in flight or the first load has not finished.
  const readyRef = useRef(false);
  useEffect(() => {
    readyRef.current = ready;
  }, [ready]);
  const reporterIdRef = useRef<string | null>(null);
  useEffect(() => {
    reporterIdRef.current = reporterId;
  }, [reporterId]);

  useEffect(() => {
    // focus + visibilitychange both fire on a tab return; coalesce the
    // burst into one refresh.
    let lastRefreshAt = 0;
    const refreshOnReturn = () => {
      if (document.visibilityState !== "visible") return;
      if (!readyRef.current || submitLockRef.current) return;
      const now = Date.now();
      if (now - lastRefreshAt < 1000) return;
      lastRefreshAt = now;
      const db = getDb();
      if (db === null) return;
      const seq = ++loadSeqRef.current;
      // A submit that starts while this refresh is in flight must not
      // have reporterId/tripSummary mutated under it — re-check the
      // lock at commit time, not only at entry.
      const canCommit = () =>
        seq === loadSeqRef.current && !submitLockRef.current;
      void (async () => {
        const linkedTrip = validTripIdParam(
          new URLSearchParams(window.location.search).get("trip_id"),
        );
        if (linkedTrip) {
          try {
            const { data, error } = await db
              .from("trips")
              .select("destination_label,departure_window_start")
              .eq("id", linkedTrip)
              .single();
            if (!canCommit()) return;
            if (!error && data) {
              setTripSummary(data);
            } else if (error) {
              // Clear only when the trip is definitively gone/unreadable
              // (no row under RLS, or access denied); a transient
              // network/5xx failure keeps the summary on screen.
              const code = (error as { code?: string }).code;
              if (
                code === "PGRST116" ||
                code === "42501" ||
                code === "PGRST301"
              ) {
                setTripSummary(null);
              }
            }
          } catch {
            // Transient exception: keep the existing summary.
          }
        }
        if (!canCommit()) return;
        // getSessionUser() never throws and returns null on BOTH an
        // expired session and a transient failure, so confirm once
        // before clearing a known reporter on a background refresh —
        // a single blip must not disable a live user's form.
        let sessionUser = await getSessionUser();
        if (!canCommit()) return;
        if (!sessionUser?.id && reporterIdRef.current !== null) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          if (!canCommit()) return;
          sessionUser = await getSessionUser();
          if (!canCommit()) return;
        }
        setReporterId(sessionUser?.id ?? null);
      })();
    };
    window.addEventListener("focus", refreshOnReturn);
    document.addEventListener("visibilitychange", refreshOnReturn);
    return () => {
      window.removeEventListener("focus", refreshOnReturn);
      document.removeEventListener("visibilitychange", refreshOnReturn);
    };
  }, []);

  // Cross-tab sign-out / account switch: the typed report (potentially
  // sensitive harassment/safety details), the linked trip's summary and
  // the enabled form under the previous reporterId must not stay on
  // screen for the next account — clear everything synchronously, then
  // reload as the live user (trip_id stays: it is in the URL and its
  // summary is re-read under the new identity's RLS).
  useAuthIdentityInvalidation(() => {
    epochRef.current += 1;
    loadSeqRef.current += 1;
    submitLockRef.current = null;
    setReporterId(null);
    setReady(false);
    setCategory("no_show");
    setSeverity("medium");
    setSeverityTouched(false);
    setDescription("");
    setSubmitting(false);
    setFormError(null);
    setNeedsOnboarding(false);
    setTripSummary(null);
    void load();
  });

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Locked (a submit is already in flight): ignore silently before
    // clearing the shared error/success slots below.
    if (submitLockRef.current) return;
    setFormError(null);
    setNeedsOnboarding(false);

    // Strip bidi/invisible controls before the min-length check:
    // the description renders raw in the admin queue, and an
    // invisible-only padding must not satisfy the 10-char floor.
    const cleanDescription = stripInvisibleControlsMultiline(description).trim();

    // Count code points, not UTF-16 units: the DB guard rejects
    // char_length(btrim(description)) < 10, so 5 emoji (10 UTF-16
    // units, 5 code points) used to pass here and fail there with
    // a misleading generic message on every retry.
    if ([...cleanDescription].length < 10) {
      setFormError("اكتب تفاصيل أكتر شوية عن اللي حصل، على الأقل ١٠ حروف.");
      return;
    }

    if (!preview && !reporterId) {
      setFormError("سجّل دخول الأول عشان نقدر نربط البلاغ بحسابك.");
      return;
    }

    // Validation above is synchronous, so acquiring here (after the
    // early returns, before the first await) cannot race a second
    // submit event, and validation failures never hold the lock.
    if (submitLockRef.current) return;
    const lockToken = Symbol();
    submitLockRef.current = lockToken;
    setSubmitting(true);
    // If the identity changes while the insert is in flight, the
    // invalidation callback has already cleared the form for the new
    // account — this submit must not write success/error state into it.
    const epoch = epochRef.current;
    const stale = () => epoch !== epochRef.current;

    try {
      const db = getDb();

      if (!preview && db && reporterId) {
        const { error } = await db.from("safety_reports").insert({
          reporter_id: reporterId,
          category,
          // Severity has no UI for data_request, so a "high"/"critical"
          // left over from a previous category must not leak into the row.
          severity: category === "data_request" ? "medium" : severity,
          description: cleanDescription,
          status: "open",
          ...(tripId ? { trip_id: tripId } : {}),
        });

        if (error) throw error;
        if (stale()) return;

        toast.success(
          category === "data_request"
            ? "طلبك وصل. فريق المراجعة هيبص عليه يدويًا، فالتنفيذ مش فوري؛ ولو محتاجين تأكيد أو تفاصيل ممكن نتواصل معاك على بيانات حسابك."
            : "بلاغك وصل. فريق المراجعة هيبص عليه يدويًا، ولو محتاجين تفاصيل ممكن نتواصل معاك على بيانات حسابك.",
        );
      } else if (!preview) {
        // Backend dropped between load and submit (db null / no
        // reporter): never fall through to the preview success path
        // and silently discard a real report.
        setFormError(
          "مفيش اتصال بالسيرفر دلوقتي، فبلاغك ما اتبعتش. جرّب تاني كمان شوية، ولو في خطر دلوقتي كلم الطوارئ ١٢٢.",
        );
      } else {
        const categoryLabel =
          categoryOptions.find((option) => option.value === category)?.label ??
          "بلاغ تجريبي";

        toast.success(
          `البلاغ التجريبي (${categoryLabel}) اتجهّز بنجاح. وضع المعاينة مش بيسجّل بلاغات حقيقية.`,
        );
      }

      // Clear only when the report actually landed (real insert or
      // true preview). On the connection-error path above the typed
      // report must survive so the retry the message asks for is
      // one tap, not a retype.
      if (!stale() && (preview || (db && reporterId)))
        setDescription((cur) =>
          stripInvisibleControlsMultiline(cur).trim() === cleanDescription ? "" : cur,
        );
    } catch (caughtError) {
      if (stale()) return;
      // The insert throws the raw PostgREST error object (not an Error
      // instance), so read the code off the object directly. The Data API
      // surfaces both a bogus ?trip_id= FK failure and an RLS rejection as
      // WRITE_CONFLICT with a generic message (never 23503, never "foreign
      // key"; live-proven by Remy's SDK probe). With tripId set, the conflict
      // can be a bogus trip or a stale reporterId after session expiry or an
      // account switch. Re-read the reporter profile first: no row and no
      // read error means RLS makes it unreadable, proving expiry-or-switch
      // (not expiry alone), so show the session message and existing sign-in
      // path. A row or failed oracle read falls back to the bogus-trip
      // message with a trip link, or the generic message without.
      const rawError =
        typeof caughtError === "object" && caughtError !== null
          ? (caughtError as { code?: string; message?: string })
          : null;
      const errorCode = rawError?.code;

      // DB guard (migration 20261211193500): 5 reports/24h per reporter
      // raises report_rate_limited (23514) — honest wait message with the
      // emergency number, not the generic retry.
      if (/report_rate_limited/i.test(rawError?.message ?? "")) {
        setFormError(
          "وصلت لحد البلاغات: ٥ بلاغات في ٢٤ ساعة. استنى لحد ما يعدي وقت على أقدم بلاغ وجرّب تاني، ولو في خطر دلوقتي كلم الطوارئ ١٢٢.",
        );
      } else if (errorCode === "WRITE_CONFLICT") {
        let revealSignIn = false;

        try {
          const db = getDb();
          if (db && reporterId) {
            const { data: reporterRow, error: oracleError } = await db
              .from("user_profiles")
              .select("user_id")
              .eq("user_id", reporterId)
              .maybeSingle();
            revealSignIn = !oracleError && reporterRow === null;
          }
        } catch {
          // A failed oracle read cannot prove expiry or an account switch.
        }
        if (stale()) return;

        if (revealSignIn) {
          // The oracle proved the profile row is unreadable, but that alone
          // cannot tell an expired session apart from a missing profile row:
          // a signed-in user who abandoned onboarding has no user_profiles
          // row, so the insert fails the reporter_id FK (folded into
          // WRITE_CONFLICT) while the session is live. Re-read the live
          // session (PR #56/#117 pattern): the same id proves the session
          // is live, so the missing row means onboarding is unfinished and
          // the remedy is completing registration, not signing in again.
          const liveUser = await getSessionUser().catch(() => null);
          if (stale()) return;
          if (liveUser && liveUser.id !== reporterId) setReporterId(liveUser.id);
          if (liveUser?.id === reporterId) {
            setNeedsOnboarding(true);
            setFormError(
              "لسه ما كمّلتش بياناتك. كمّل التسجيل الأول وبعدين ابعت البلاغ.",
            );
          } else {
            setFormError(
              "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
            );
            setReporterId(null);
          }
        } else if (tripId != null) {
          setFormError(
            "الرحلة المرتبطة بالبلاغ ده مش موجودة — ممكن تكون اتحذفت. البلاغ ما اتسجّلش؛ افتح صفحة الأمان من غير رابط رحلة وجرّب تاني.",
          );
        } else {
          setFormError("معرفناش نسجّل البلاغ دلوقتي. جرّب تاني بعد شوية.");
        }
      } else {
        setFormError("معرفناش نسجّل البلاغ دلوقتي. جرّب تاني بعد شوية.");
      }
    } finally {
      const ownsLock = submitLockRef.current === lockToken;
      if (ownsLock) submitLockRef.current = null;
      if (!stale() && ownsLock) setSubmitting(false);
    }
  }

  return (
    <main
      dir="rtl"
      aria-labelledby="safety-heading"
      className="min-h-full bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]"
    >
      <div className="mx-auto w-full max-w-[430px] space-y-6 px-4 pb-28 pt-6">
        <Link
          href="/"
          className="tap inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-bold text-[var(--fs-brand-text)]"
        >
          <ArrowRight className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
          ارجع للرئيسية
        </Link>
        <header className="fs-rise">
          <p className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">فير شير</p>
          <h1 id="safety-heading" className="mt-1 text-[26px] font-bold leading-[1.35] tracking-tight">الأمان والمساعدة</h1>
          <p className="mt-2 max-w-[340px] text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
            لو في خطر دلوقتي، كلم الطوارئ فورًا. لأي مشكلة في رحلة أو طلب يخص
            بياناتك، سجّل دخول وابعتلنا التفاصيل من النموذج تحت، وإحنا بنراجعها يدويًا.
          </p>
        </header>

        {preview && (
          <div className="rounded-[20px] border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-4 text-[13px] leading-relaxed text-[var(--fs-text-muted)]">
            <strong className="text-[var(--fs-text)]">وضع المعاينة:</strong> تقدر تجرب الفورم ببيانات وهمية، لكن
            مفيش بلاغ حقيقي بيتسجل أو بيتبعت للمراجعة.
          </div>
        )}

        <section aria-labelledby="safety-emergency-heading" className="fs-rise fs-rise-1 rounded-[20px] border border-[var(--fs-danger-border)] bg-[var(--fs-surface-1)] p-5 shadow-[var(--fs-shadow-card)]">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-danger-bg)] text-[var(--fs-danger)]">
              <Siren className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
            </span>
            <div>
              <h2 id="safety-emergency-heading" className="text-[20px] font-bold leading-snug">خطر دلوقتي؟</h2>
              <p className="mt-0.5 text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
                متستناش تملا فورم؛ اتصل بالطوارئ على طول.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <a href="tel:122" className="fs-emergency tap min-h-[96px] justify-between rounded-[20px] p-4 transition active:scale-[0.97]">
              <span className="flex items-center justify-between">
                <PhoneCall className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                <span dir="ltr" className="text-[36px] font-extrabold leading-none tracking-tight tabular-nums">122</span>
              </span>
              <span className="text-[14px] font-bold">النجدة · الشرطة</span>
            </a>
            <a href="tel:123" className="fs-emergency tap min-h-[96px] justify-between rounded-[20px] p-4 transition active:scale-[0.97]">
              <span className="flex items-center justify-between">
                <PhoneCall className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                <span dir="ltr" className="text-[36px] font-extrabold leading-none tracking-tight tabular-nums">123</span>
              </span>
              <span className="text-[14px] font-bold">الإسعاف</span>
            </a>
          </div>
        </section>

        <section aria-labelledby="safety-how-heading" className="fs-card rounded-[20px] p-5">
          <h2 id="safety-how-heading" className="mb-4 flex items-center gap-2.5 text-[20px] font-bold leading-snug">
            <ShieldCheck className="h-5 w-5 text-[var(--fs-accent-text)]" strokeWidth={2.2} aria-hidden="true" />
            إزاي بنحافظ على أمانك؟
          </h2>
          <ul className="space-y-3 text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--fs-brand)]" />
              <span><strong className="text-[var(--fs-text)]">طلبة جامعة هليوبوليس بس:</strong> التصفح ممكن من غير حساب، لكن الانضمام أو بدء رحلة محتاج حساب طالب موثّق. التفعيل يا إما بدخول جوجل بإيميل <span dir="ltr" className="inline-block">@hu.edu.eg</span> مع تأكيد الاسم والكلية والنوع، يا إما بإثبات طالب بيتراجع يدويًا من الإدارة.</span>
            </li>
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--fs-brand)]" />
              <span><strong className="text-[var(--fs-text)]">سائقين موثّقين يدويًا:</strong> بنراجع رخصة القيادة ورخصة العربية يدويًا، والنشر محتاج كمان طالب موثّق واعتماد سواق وعربية معتمدة واشتراك مفعّل عن الشهر الحالي — مش أي شرط لوحده بيكفي.</span>
            </li>
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--fs-brand)]" />
              <span><strong className="text-[var(--fs-text)]">فلوس الرحلة كاش وبس:</strong> الأجرة بتتدفع كاش عند الوصول للسائق أو لمنظّم الجروب، والمنصة ما بتاخدش أي نسبة منها ولا بتطلب من الراكب أي تحويل. التحويل الوحيد في فير شير هو اشتراك السائق: ٢٠٠ جنيه عن الشهر الميلادي بإنستاباي من صفحة الاشتراك بس، من غير خصم أو تجديد تلقائي — أي حد يطلب منك تحويل بره كده ما تحوّلش وبلّغ من النموذج تحت.</span>
            </li>
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--fs-brand)]" />
              <span><strong className="text-[var(--fs-text)]">خصوصية بياناتك:</strong> رقم موبايلك الخاص مش بيظهر لأي طالب، ومستنداتك بتتراجع من الإدارة بس ومش بتظهر لأي طالب. والتتبع المباشر للسواق بس: بيبدأ لما السواق يفعّله بنفسه، وساعتها بيظهر لأعضاء الرحلة بس، والموقع المقرّب (لأقرب حوالي ١١١ متر، مش الموقع الدقيق) بيتبعت لخدمة خرايط خارجية لحساب وقت الوصول.</span>
            </li>
          </ul>
        </section>

        <form
          onSubmit={submitReport}
          aria-labelledby="safety-report-heading"
          className="fs-card rounded-[20px] p-5"
        >
          <div className="mb-5">
            <h2 id="safety-report-heading" className="text-[20px] font-bold leading-snug">{category === "data_request" ? "طلب حذف أو تصدير بياناتك" : "اعمل بلاغ"}</h2>
            <p className="mt-1 text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
              اكتب اللي حصل ومين وإمتى وأنهي رحلة لو تعرف، لأن النموذج مش بيختار
              شخص مبلّغ عنه تلقائيًا. ومتحطش بيانات حساسة زي كلمات السر أو بيانات بطاقات الدفع.
            </p>
          </div>

          {!preview && ready && !reporterId && (
            <div className="mb-5 rounded-[20px] border border-[var(--fs-amber-border,var(--fs-border-subtle))] bg-[var(--fs-c-amber-bg)] p-4 text-[14px] leading-relaxed text-[var(--fs-c-amber-text)]">
              <p>لازم تسجّل دخول عشان نربط البلاغ بحسابك، ولو احتجنا تفاصيل ممكن نتابع معاك على بيانات حسابك.</p>
              <Link
                href="/auth?mode=signin&redirect=/safety"
                className="tap mt-3 inline-flex min-h-[48px] items-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-5 text-[14px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985]"
              >
                سجّل دخول دلوقتي
              </Link>
            </div>
          )}

          <div className={!preview && reporterId === null ? "space-y-5 opacity-50" : "space-y-5"}>
            <div>
              {tripId ? (
                <p className="mb-4 rounded-xl bg-[var(--fs-surface-2)] p-3.5 text-[13px] font-semibold leading-relaxed text-[var(--fs-text-muted)]">
                  {tripSummary
                    ? `البلاغ ده مرتبط برحلة: ${tripSummary.destination_label ?? "مشوار من الجامعة"}${tripSummary.departure_window_start ? ` — التحرك من ${new Intl.DateTimeFormat("ar-EG", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "Africa/Cairo" }).format(new Date(tripSummary.departure_window_start))}` : ""}.`
                    : "البلاغ ده مرتبط برحلة محددة، وهنربطه بيها تلقائيًا مع بلاغك."}{" "}
                  <Link
                    href={`/trips/${encodeURIComponent(tripId)}/lobby`}
                    className="font-extrabold text-[var(--fs-brand-text)] underline"
                  >
                    رجوع للوبي الرحلة
                  </Link>
                </p>
              ) : null}
              <label htmlFor="report-category" className="mb-2 block text-[14px] font-semibold">
                نوع المشكلة
              </label>
              <select
                id="report-category"
                value={category}
                disabled={!preview && reporterId === null}
                onChange={(event) => {
                  const next = event.target.value as ReportCategory;
                  setCategory(next);
                  // Round 13: serious categories default to high severity
                  // unless the user already picked one explicitly.
                  if (
                    !severityTouched &&
                    (next === "harassment" || next === "unsafe_driving")
                  ) {
                    setSeverity("high");
                  }
                }}
                className="h-12 w-full rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3.5 text-[14px] font-medium text-[var(--fs-text)] outline-none transition focus:border-[var(--fs-border-focus)] disabled:opacity-60"
              >
                {categoryOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            {category !== "data_request" && (
            <div>
              <label htmlFor="report-severity" className="mb-2 block text-[14px] font-semibold">
                درجة الخطورة
              </label>
              <select
                id="report-severity"
                aria-describedby="report-severity-hint"
                value={severity}
                disabled={!preview && reporterId === null}
                onChange={(event) => {
                  setSeverityTouched(true);
                  setSeverity(event.target.value as ReportSeverity);
                }}
                className="h-12 w-full rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3.5 text-[14px] font-medium text-[var(--fs-text)] outline-none transition focus:border-[var(--fs-border-focus)] disabled:opacity-60"
              >
                {severityOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p id="report-severity-hint" className="mt-1.5 text-[12px] leading-relaxed text-[var(--fs-text-muted)]">
                اختيار «حرجة» مش بيتصل بالطوارئ ولا بيضمن رد فوري؛ البلاغ بيتراجع يدويًا. لو في خطر دلوقتي اتصل بـ١٢٢ أو ١٢٣.
              </p>
            </div>
            )}

            <div>
              <label
                htmlFor="report-description"
                className="mb-2 block text-[14px] font-semibold"
              >
                {category === "data_request" ? "اكتب طلبك بالتفصيل" : "إيه اللي حصل؟"}{" "}
                <span className="font-medium text-[var(--fs-text-muted)]">(١٠ حروف على الأقل و٢٠٠٠ حرف بالكتير، والمسافات في الأول والآخر مش بتتحسب في الحد الأدنى)</span>
              </label>
              <textarea
                id="report-description"
                aria-describedby="report-description-count"
                value={description}
                disabled={!preview && reporterId === null}
                onChange={(event) =>
                  // Cap by code points (DB char_length <= 2000), not
                  // maxLength's UTF-16 units. Leave IME composition
                  // alone; the composition-end change caps it.
                  setDescription(
                    (event.nativeEvent as InputEvent).isComposing
                      ? event.target.value
                      : capCodePoints(event.target.value, 2000),
                  )
                }
                rows={6}
                placeholder={
                  category === "data_request"
                    ? "مثال: عايز أحذف حسابي وكل بياناتي، أو عايز نسخة من بياناتي..."
                    : "مثال: الرحلة كانت الساعة كذا، والسوّاق عمل كذا..."
                }
                className="min-h-[160px] w-full resize-y rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] p-3.5 text-[14px] leading-relaxed text-[var(--fs-text)] outline-none transition placeholder:text-[var(--fs-text-subtle)] focus:border-[var(--fs-border-focus)] disabled:opacity-60"
              />
              <p id="report-description-count" className="mt-1.5 text-left text-[12px] tabular-nums text-[var(--fs-text-muted)]" dir="ltr">
                {[...description].length}/2000
              </p>
            </div>
          </div>

          {!preview && needsOnboarding && (
            <div className="mt-5 rounded-[20px] bg-[var(--fs-c-amber-bg)] p-4 text-[14px] leading-relaxed text-[var(--fs-c-amber-text)]">
              كمّل بيانات حسابك عشان نقدر نربط البلاغ بحسابك.{" "}
              <Link href="/onboarding" className="font-bold underline">
                كمّل التسجيل
              </Link>
            </div>
          )}

          {formError && (
            <p role="alert" className="mt-5 rounded-[20px] border border-[var(--fs-danger-border)] bg-[var(--fs-c-danger-bg)] p-4 text-[14px] font-medium leading-relaxed text-[var(--fs-danger)]">
              {formError}
            </p>
          )}


          <button
            type="submit"
            aria-busy={submitting || undefined}
            disabled={
              !ready || submitting || (!preview && reporterId === null)
            }
            className="tap flex h-[52px] w-full items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 text-[15px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-60 disabled:shadow-none disabled:active:scale-100 mt-5"
          >
            {submitting
              ? category === "data_request"
                ? "بنبعت الطلب..."
                : "بنبعت البلاغ..."
              : !preview && ready && !reporterId
                ? category === "data_request"
                  ? "سجّل دخول لإرسال الطلب"
                  : "سجّل دخول لإرسال البلاغ"
                : category === "data_request"
                  ? "ابعت الطلب للمراجعة"
                  : "ابعت البلاغ للمراجعة"}
          </button>
        </form>

        <section aria-labelledby="safety-reports-handling-heading" className="fs-card rounded-[20px] p-5">
          <h2 id="safety-reports-handling-heading" className="mb-3 flex items-center gap-2.5 text-[16px] font-bold leading-snug">
            <ShieldCheck className="h-5 w-5 text-[var(--fs-accent-text)]" strokeWidth={2.2} aria-hidden="true" />
            إزاي بنتعامل مع البلاغات؟
          </h2>
          <p className="text-[14px] leading-relaxed text-[var(--fs-text-muted)]">
            بلاغك بيظهر لإدارة المنصة بس، وأي شخص مذكور فيه مش بيشوفه
            في التطبيق، ومفيش صفحة لمتابعة حالة البلاغ. كل بلاغ بيتراجع
            يدويًا من الإدارة، ومفيش إجراء تلقائي بمجرد إرسال البلاغ —
            ولو احتجنا تفاصيل ممكن نتواصل معاك على بيانات حسابك. لو البلاغ ثبت، ممكن نقيّد حساب المخالف أو
            نوقفه خالص، حسب خطورة اللي عمله. وتكرار عدم الحضور للرحلات من
            غير ما تغادر الجروب قبلها ممكن يتحسب عليك في المراجعة.
            الحد الأقصى ٥ بلاغات في ٢٤ ساعة لكل حساب. وطلبات حذف أو تصدير البيانات تنفيذها يدوي بره التطبيق بعد المراجعة، مش حذف أو تصدير فوري من الصفحة دي. ولو في خطر فوري، استخدم أرقام الطوارئ فوق قبل أي حاجة.
          </p>
        </section>

        <FsLegalCrossNav current="safety" />
      </div>
    </main>
  );
}

// Keyed by the URL identity (trip_id + type): same-route client
// navigation between /safety variants (header/footer plain /safety
// from ?trip_id=<id> or ?type=data_request, back/forward between
// two variants) reuses the component instance, and the inner page
// reads those params only on mount — so the form kept trip A's
// linked tripId/category/description under a clean or trip-B URL,
// and a report could be filed against the wrong trip. Explicit
// navigation to a different trip/type remounts fresh; interactions
// on the same URL are unaffected. Same stale-state class as the
// trip-pages (#1470), matches (#1476) and auth (#1478) remounts.
function SafetyKeyed() {
  const searchParams = useSearchParams();
  const tripKey = validTripIdParam(searchParams.get("trip_id")) ?? "";
  const typeKey = searchParams.get("type") ?? "";
  return <SafetyPageInner key={`${tripKey}|${typeKey}`} />;
}

export default function SafetyPage() {
  return (
    <Suspense
      fallback={
        <main
          dir="rtl"
          className="min-h-full bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]"
          role="status"
          aria-label="بنجهّز صفحة الأمان والمساعدة"
        >
          <div className="mx-auto w-full max-w-[430px] space-y-6 px-4 pb-28 pt-6" aria-hidden="true">
            <div className="fs-skeleton h-6 w-36" />
            <div className="fs-skeleton h-9 w-3/4" />
            <div className="fs-skeleton h-14 w-full" />
            <div className="fs-skeleton h-14 w-full" />
            <div className="fs-skeleton h-14 w-full" />
          </div>
        </main>
      }
    >
      <SafetyKeyed />
    </Suspense>
  );
}
