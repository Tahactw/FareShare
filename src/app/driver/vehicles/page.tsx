"use client";

import Link from "next/link";


import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  getDb,
  getSessionUser,
  isBackendConfigured,
  type UserProfile,
  type Vehicle,
  type VerificationSubmission,
} from "@/lib/backend";
import {
  deleteVerificationFile,
  DOCUMENT_ACCEPT,
  DOCUMENT_MIME_TYPES,
  isAllowedUploadFile,
  resolvedUploadMimeType,
  uploadVerificationFile,
  verificationObjectKey,
  type UploadStage,
} from "@/lib/upload";
import {
  coveringSubscription,
  type DriverSubscription,
} from "@/lib/driver-subscription";
import { subscriptionStepGate } from "@/lib/driver-eligibility";
import { FsGuestGate } from "@/components/FsPolishC";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { normalizeDigits } from "@/lib/normalize-digits";
import {
  capCodePoints,
  stripInvisibleControls,
} from "@/lib/invisible-controls";
import { errorCode } from "@/lib/safe-error-log";
import {
  Car,
  Check,
  Clock,
  FileCheck2,
  Lock,
  ShieldCheck,
  BadgeCheck,
  IdCard,
  Snowflake,
  Upload,
  Users,
  Wallet,
} from "lucide-react";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { useToast } from "@/components/Toast";
import { usePolling } from "@/lib/usePolling";

type VehicleRow = Pick<
  Vehicle,
  | "id"
  | "driver_id"
  | "make"
  | "model"
  | "model_year"
  | "color"
  | "plate_number"
  | "max_passenger_seats"
  | "has_ac"
  | "verification_status"
>;

type SubmissionRow = Pick<
  VerificationSubmission,
  | "id"
  | "user_id"
  | "submission_type"
  | "s3_object_key"
  | "status"
  | "rejection_reason"
> & {
  created_at?: string | null;
};

type Identity = {
  userId: string | null;
  campusId: string | null;
};

type VehicleForm = {
  make: string;
  model: string;
  modelYear: string;
  color: string;
  plateNumber: string;
  seats: string;
  hasAc: boolean;
};

const DOCUMENT_TYPES = [
  {
    type: "driver_license",
    title: "رخصة القيادة",
    description: "ارفع صورة واضحة لرخصة سارية من قدام، أو ملف PDF.",
  },
  {
    type: "vehicle_registration",
    title: "رخصة العربية",
    description: "ارفع صورة واضحة لرخصة العربية أو ملف PDF، وتأكد إن البيانات مقروءة.",
  },
] as const;

type DocumentType = (typeof DOCUMENT_TYPES)[number]["type"];

const PREVIEW_USER_ID = "preview-driver";
const numberFormatter = new Intl.NumberFormat("ar-EG", {
  maximumFractionDigits: 0,
  useGrouping: false,
});
// Issue #999: Tailwind UI form reference — grid-cols-2 gap-3 with h-11
// inputs and explicit light/dark borders (via --fs-border-subtle).
// w-full + min-w-0 keep each input inside its grid cell at 390px so
// make/model/year/color never cramp or overflow their column.
const inputClassName =
  "fs-input !h-11 !min-h-11 w-full min-w-0 !rounded-xl !border-[var(--fs-border-subtle)] !bg-[var(--fs-surface-2)] !px-3 !text-sm tabular-nums placeholder:text-[var(--fs-text-subtle)]";
const primaryButtonClassName =
  "tap flex h-[52px] items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] px-4 font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClassName =
  "tap flex min-h-[44px] shrink-0 items-center justify-center whitespace-nowrap rounded-2xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-4 py-2.5 text-sm font-bold text-[var(--fs-text)] transition active:scale-[0.985] disabled:cursor-not-allowed disabled:opacity-50";

// Taha (2026-12-10): «مفيش عربياتي هي عربية واحده» — one car per driver,
// enforced by a unique index + guard trigger (migration 20261210124500).
const MOCK_VEHICLE: VehicleRow = {
  id: "preview-vehicle-1",
  driver_id: PREVIEW_USER_ID,
  make: "Hyundai",
  model: "Elantra",
  model_year: 2022,
  color: "فضي",
  plate_number: "أ ب ج ١٢٣",
  max_passenger_seats: 3,
  has_ac: true,
  verification_status: "verified",
};

const MOCK_SUBMISSIONS: SubmissionRow[] = [
  {
    id: "preview-submission-1",
    user_id: PREVIEW_USER_ID,
    submission_type: "driver_license",
    s3_object_key:
      "verifications/preview-driver/driver_license-1735689600000.jpg",
    status: "pending",
    created_at: "2025-01-01T10:00:00.000Z",
  },
];

function createEmptyVehicleForm(): VehicleForm {
  return {
    make: "",
    model: "",
    modelYear: String(new Date().getFullYear()),
    color: "",
    plateNumber: "",
    seats: "3",
    hasAc: true,
  };
}

function VehicleStatusBadge({ status }: { status: string }) {
  const config =
    status === "verified"
      ? { label: "موثّقة", className: "fs-pill-ok", Icon: ShieldCheck }
      : status === "rejected"
        ? { label: "مرفوضة", className: "fs-pill-bad", Icon: Lock }
        : status === "inactive"
          ? { label: "غير نشطة", className: "fs-pill-mute", Icon: Clock }
          : { label: "قيد المراجعة", className: "fs-pill-wait", Icon: Clock };
  const { Icon } = config;
  return (
    <span className={`fs-pill ${config.className}`}>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
      {config.label}
    </span>
  );
}

function SubmissionStatusBadge({ status }: { status: string }) {
  const config =
    status === "approved"
      ? { label: "مقبول", className: "fs-pill-ok", Icon: Check }
      : status === "rejected"
        ? { label: "مرفوض", className: "fs-pill-bad", Icon: Lock }
        : status === "expired"
          ? { label: "منتهي", className: "fs-pill-mute", Icon: Clock }
          : { label: "قيد المراجعة", className: "fs-pill-wait", Icon: Clock };
  const { Icon } = config;
  return (
    <span className={`fs-pill ${config.className}`}>
      <Icon className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
      {config.label}
    </span>
  );
}

/* Activation journey (Gemini critique 2026-12-15): the driver always
   sees which of the four steps blocks them — car, license, car
   registration, subscription — instead of five equal stacked cards. */
function DriverJourney({
  vehicle,
  submissions,
  driverStatus,
  studentStatus,
  subscriptionActive,
  subscriptionPendingProof,
  subscriptionCancelRequested,
}: {
  vehicle: VehicleRow | null;
  submissions: SubmissionRow[];
  driverStatus: string;
  studentStatus: string | null;
  subscriptionActive: boolean | null;
  subscriptionPendingProof: boolean;
  subscriptionCancelRequested: boolean;
}) {
  const latest = (type: string) =>
    submissions.find((row) => row.submission_type === type);
  const subGate = subscriptionStepGate(
    driverStatus,
    studentStatus,
    vehicle?.verification_status ?? null,
  );
  const docState = (type: string): "done" | "wait" | "todo" => {
    const row = latest(type);
    if (row?.status === "approved") return "done";
    if (row?.status === "pending") return "wait";
    return "todo";
  };
  const steps = [
    {
      label: "بيانات العربية",
      hint: vehicle
        ? vehicle.verification_status === "rejected"
          ? "اترفضت — عدّل البيانات وارفع رخصة العربية تاني"
          : vehicle.verification_status === "verified"
            ? `${vehicle.make} ${vehicle.model} — موثّقة`
            : `${vehicle.make} ${vehicle.model} — لسه مش موثّقة`
        : "ضيف عربيتك الأول",
      state: vehicle ? ("done" as const) : ("todo" as const),
      Icon: Car,
    },
    {
      label: "رخصة القيادة",
      hint:
        docState("driver_license") === "done"
          ? "اتقبلت"
          : docState("driver_license") === "wait"
            ? "قيد المراجعة"
            : "ارفع صورة واضحة أو ملف PDF",
      state: docState("driver_license"),
      Icon: ShieldCheck,
    },
    {
      label: "رخصة العربية",
      // A registration approved before an identity edit does NOT verify
      // the current car (vehicle returns to pending, publish blocked) —
      // done only when the car itself is verified, never from the stale
      // approved submission (same rule as the amber banner below).
      hint:
        vehicle?.verification_status === "verified"
          ? "العربية موثّقة"
          : docState("vehicle_registration") === "wait"
            ? "قيد المراجعة"
            : latest("vehicle_registration")?.status === "approved"
              ? "ارفع رخصة العربية تاني عشان نراجعها على بيانات العربية الحالية"
              : "ارفع صورة الرخصة أو ملف PDF",
      state:
        vehicle?.verification_status === "verified"
          ? ("done" as const)
          : docState("vehicle_registration") === "wait"
            ? ("wait" as const)
            : ("todo" as const),
      Icon: FileCheck2,
    },
    {
      label: "الاشتراك الشهري",
      // The pay step opens only when he can publish (verified student
      // + verified car): unlocking on driver_status alone pitched
      // 200 EGP to drivers the payment gate then blocked (Gemini
      // 2026-12-17, copy verbatim; gate order student, then car).
      hint:
        subscriptionActive === true
          ? "مفعّل — ١٠٠٪ ليك كاش"
          : subscriptionPendingProof
            ? "إثبات الدفع قيد المراجعة"
            : subscriptionCancelRequested
              ? "طلب الإلغاء والاسترداد قيد المراجعة"
              : subGate === "open"
                ? "٢٠٠ جنيه إنستاباي للشهر الميلادي الحالي"
                : subGate === "locked_student"
                  ? "لازم توثّق حسابك الجامعي الأول"
                  : subGate === "locked_vehicle_rejected"
                    ? "بيانات عربيتك اترفضت — عدّلها وارفعها تاني"
                    : subGate === "locked_vehicle_pending"
                      ? "مستنيين مراجعة وتوثيق بيانات عربيتك"
                      : subGate === "locked_no_vehicle"
                        ? "ضيف عربيتك الأول"
                        : "بيتفتح بعد موافقة الإدارة",
      state:
        subscriptionActive === true
          ? ("done" as const)
          : subscriptionPendingProof || subscriptionCancelRequested
            ? ("wait" as const)
            : subGate === "open"
              ? ("todo" as const)
              : ("locked" as const),
      Icon: Wallet,
    },
  ];
  const doneCount = steps.filter((step) => step.state === "done").length;
  const currentIndex = steps.findIndex((step) => step.state !== "done");
  return (
    <section
      aria-label="خطوات تفعيل حساب السائق"
      className="fs-rise fs-rise-1 fs-card rounded-[20px] p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[16px] font-bold text-[var(--fs-text)]">
          {driverStatus === "verified" &&
          studentStatus === "verified" &&
          vehicle?.verification_status === "verified" &&
          subscriptionActive === true
            ? "حسابك جاهز تنزّل رحلاتك"
            : driverStatus === "verified" &&
                studentStatus === "verified" &&
                vehicle?.verification_status === "verified" &&
                subscriptionActive === false &&
                !subscriptionPendingProof &&
                !subscriptionCancelRequested
              ? "عربيتك موثّقة — فاضل تفعيل الاشتراك (بيغطي الشهر الميلادي الحالي لحد آخر يوم في الشهر)"
              : `خطوة ${"١٢٣٤"[Math.min(doneCount, 3)]} من ٤ لتفعيل حسابك`}
        </h2>
        <span
          className="fs-pill fs-pill-wait"
          aria-label={`خلصت ${"٠١٢٣٤"[doneCount]} من ٤ خطوات`}
        >
          {"٠١٢٣٤"[doneCount]}/٤ خلصت
        </span>
      </div>
      <div className="fs-seg-track mt-3" aria-hidden="true">
        {steps.map((step, index) => (
          <span
            key={step.label}
            className={`fs-seg ${
              step.state === "done"
                ? "fs-seg-done"
                : index === currentIndex
                  ? "fs-seg-current"
                  : ""
            }`}
          />
        ))}
      </div>
      <ol className="mt-4 space-y-3">
        {steps.map((step, index) => (
          <li
            key={step.label}
            className="flex items-center gap-3"
            aria-current={index === currentIndex ? "step" : undefined}
          >
            <span
              className={`fs-step-dot ${
                step.state === "done"
                  ? "fs-step-done"
                  : index === currentIndex
                    ? "fs-step-current"
                    : ""
              }`}
            >
              {step.state === "done" ? (
                <Check className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
              ) : step.state === "locked" ? (
                <Lock className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
              ) : (
                <step.Icon className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              )}
              <span className="sr-only">
                {step.state === "done"
                  ? "خلصت: "
                  : step.state === "locked"
                    ? "لسه مقفولة: "
                    : step.state === "wait"
                      ? "قيد المراجعة: "
                      : "الخطوة الجاية: "}
              </span>
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-[var(--fs-text)]">
                {step.label}
              </span>
              <span className="block text-[12px] text-[var(--fs-text-muted)]">{step.hint}</span>
            </span>
            {step.state === "wait" ? (
              <span className="fs-pill fs-pill-wait">قيد المراجعة</span>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

function driverStatusLabel(status: string): string {
  if (status === "verified") return "سائق موثّق";
  if (status === "pending_review") return "التوثيق قيد المراجعة";
  if (status === "rejected") return "التوثيق مرفوض";
  return "لسه محتاج توثيق";
}

export default function DriverVehiclesPage() {
  const [identity, setIdentity] = useState<Identity>({
    userId: null,
    campusId: null,
  });
  const [isPreview, setIsPreview] = useState(false);
  const [loading, setLoading] = useState(true);
  const [vehicle, setVehicle] = useState<VehicleRow | null>(null);
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [form, setForm] = useState<VehicleForm>(createEmptyVehicleForm);
  const [showVehicleForm, setShowVehicleForm] = useState(false);
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [driverStatus, setDriverStatus] = useState("");
  // null = unknown (not loaded / read failed): the subscription
  // pitch fails closed on it, never sells on an unread state.
  const [studentStatus, setStudentStatus] = useState<string | null>(null);
  const [subscriptionActive, setSubscriptionActive] = useState<boolean | null>(null);
  // A paid proof awaiting admin confirmation (or a cancellation awaiting
  // its refund) is not «not subscribed yet»: reducing the rows to the
  // active boolean alone showed the pay-200 activation pitch to a driver
  // who already paid (double-pay invite) or is owed a refund.
  const [subscriptionPendingProof, setSubscriptionPendingProof] =
    useState(false);
  const [subscriptionCancelRequested, setSubscriptionCancelRequested] =
    useState(false);
  const [uploadingType, setUploadingType] = useState<DocumentType | null>(null);
  // #943: approved-document replacement confirmation (in-brand sheet
  // instead of the browser confirm dialog). Holds the document type awaiting the
  // driver's decision; cancel clears it with zero change.
  const [pendingReplaceType, setPendingReplaceType] =
    useState<DocumentType | null>(null);
  // One-shot pass for the input click that follows a confirmed replace:
  // the input's own click guard (keyboard activation bypasses the
  // label) lets this one through and re-arms immediately (#818).
  const confirmedReplaceRef = useRef<DocumentType | null>(null);
  // Mirror for the silent-refresh guards: a background poll must not
  // swap the submissions underneath the open replace sheet.
  const pendingReplaceTypeRef = useRef<DocumentType | null>(null);
  useEffect(() => {
    pendingReplaceTypeRef.current = pendingReplaceType;
  }, [pendingReplaceType]);
  const [uploadStage, setUploadStage] = useState<UploadStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vehicleLoadFailed, setVehicleLoadFailed] = useState(false);
  const toast = useToast();

  const userId = identity.userId ?? (isPreview ? PREVIEW_USER_ID : null);
  // Sequence guard: a load started for the previous account must not
  // commit after a cross-tab identity change cleared the page.
  const loadSeqRef = useRef(0);
  // Identity epoch: bumped on cross-tab identity change so an in-flight
  // save/upload started by the previous account cannot graft its vehicle,
  // submission, driver status, or messages onto the new account's page
  // (profile #191 / subscription-card #196 / summary+meetup #200 pattern).
  const identityEpochRef = useRef(0);
  // Cross-action lock (matches/commute/subscription pattern): save-car and
  // document-upload each disabled only themselves, so on a slow network both
  // ran concurrently and clobbered the shared error/feedback slots (upload
  // feedback could still claim «لسه موثّق» while a concurrent identity edit
  // flipped the car to pending). One synchronous owner-token lock, acquired
  // at handler entry, released token-checked on validation returns + finally.
  const actionLockRef = useRef<symbol | null>(null);
  // Mirror for the silent-refresh commit guard below: a background
  // refresh must not swap the vehicle underneath an open edit form
  // (handleSaveVehicle derives id/identityChanged/wasVerified from
  // the vehicle state the form was opened against).
  const showVehicleFormRef = useRef(false);
  useEffect(() => {
    showVehicleFormRef.current = showVehicleForm;
  }, [showVehicleForm]);
  // Silent refresh must not start during a foreground load: it bumps
  // the load sequence, which would discard that load and strand the
  // loading skeleton (silent loads never clear it).
  const loadingRef = useRef(true);
  useEffect(() => {
    loadingRef.current = loading;
  }, [loading]);

  const loadPage = useCallback(async (silent = false): Promise<boolean> => {
    const seq = ++loadSeqRef.current;
    const epoch = identityEpochRef.current;
    const stale = () => seq !== loadSeqRef.current;
    // Silent (background) refresh: never flash the loading skeleton,
    // clear banners, or commit over an in-flight save/upload or an
    // open vehicle form — and never replace good data with an error
    // state on a transient poll failure (the next tick retries).
    const silentBlocked = () =>
      silent &&
      (epoch !== identityEpochRef.current ||
        actionLockRef.current !== null ||
        pendingReplaceTypeRef.current !== null ||
        showVehicleFormRef.current);
    if (!silent) {
      setLoading(true);
      setError(null);
      setVehicleLoadFailed(false);
    }

    // Session-strict: the live session is the only source of truth. A stale
    // stored id must never resurrect a signed-out user; an expired session
    // must reach «محتاجين تسجيل الدخول». A signed-in user with cleared
    // localStorage still resolves via the live session (Round 17 case).
    const sessionUser = await getSessionUser();
    if (stale() || silentBlocked()) return true;
    const liveUserId = sessionUser?.id ?? null;
    let campusId: string | null = null;
    try {
      campusId = window.localStorage.getItem("fareshare_campus_id");
    } catch {
      // Best-effort hint read: blocked storage must not abort the load
      // after the live session already resolved; campus stays null.
    }
    setIdentity({ userId: liveUserId, campusId });

    const db = getDb();

    // Silent refresh never touches preview mock state or clears a
    // signed-out page — identity invalidation owns those transitions.
    if (silent && (!db || !liveUserId)) return false;

    if (!db) {
      if (isBackendConfigured()) {
        // Backend configured but init failed: never seed the mock
        // vehicle/submissions or a fake pending_review status —
        // show the same load-failure state as a failed fetch.
        setIsPreview(false);
        setVehicleLoadFailed(true);
        setError("مقدرناش نحمّل بيانات العربية. جرّب تاني بعد شوية.");
        setLoading(false);
        return false;
      }
      setIsPreview(true);
      setVehicle(MOCK_VEHICLE);
      setSubmissions(MOCK_SUBMISSIONS);
      setDriverStatus("pending_review");
      setLoading(false);
      return true;
    }

    setIsPreview(false);

    if (!liveUserId) {
      setVehicle(null);
      setSubmissions([]);
      setLoading(false);
      return true;
    }

    try {
      const [vehiclesResult, submissionsResult, profileResult, subscriptionResult] =
        await Promise.all([
          db
            .from("vehicles")
            .select("*")
            .eq("driver_id", liveUserId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(1),
          db
            .from("verification_submissions")
            .select("*")
            .eq("user_id", liveUserId)
            .in("submission_type", [
              "driver_license",
              "vehicle_registration",
            ])
            .order("created_at", { ascending: false })
            .order("id", { ascending: false }),
          db
            .from("user_profiles")
            .select("driver_status,student_status")
            .eq("user_id", liveUserId)
            .maybeSingle(),
          db
            .from("driver_subscriptions")
            .select("*")
            .eq("user_id", liveUserId)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(4),
        ]);

      if (stale() || silentBlocked()) return true;
      // Apply each successful read independently: discarding a loaded
      // vehicle because submissions/profile failed rendered a false,
      // actionable «no car — add yours» state (one-car constraint then
      // blocked the driver). Only a failed vehicles read is fatal, and
      // it must not look like «no vehicle» either.
      if (vehiclesResult.error) throw vehiclesResult.error;
      setVehicle(
        ((vehiclesResult.data ?? [])[0] as unknown as VehicleRow) ?? null,
      );
      if (!submissionsResult.error) {
        setSubmissions(
          (submissionsResult.data ?? []) as unknown as SubmissionRow[],
        );
      }
      if (!profileResult.error) {
        const profile = profileResult.data as unknown as Pick<
          UserProfile,
          "driver_status" | "student_status"
        > | null;
        setDriverStatus(profile?.driver_status ?? "");
        setStudentStatus(profile?.student_status ?? null);
      }
      if (!subscriptionResult.error) {
        const subscriptionRows = (subscriptionResult.data ??
          []) as unknown as DriverSubscription[];
        setSubscriptionActive(coveringSubscription(subscriptionRows) !== null);
        setSubscriptionPendingProof(
          subscriptionRows.some((row) => row.status === "proof_submitted"),
        );
        setSubscriptionCancelRequested(
          subscriptionRows.some((row) => row.status === "cancel_requested"),
        );
      }
      if (
        submissionsResult.error ||
        profileResult.error ||
        subscriptionResult.error
      ) {
        if (!silent) {
          setError("جزء من بياناتك ما اتحمّلش. جرّب تحديث الصفحة.");
        }
      } else if (silent && !subscriptionResult.error) {
        // Full silent recovery: clear only load-failure state left by
        // an earlier failed load — never a save/upload banner.
        setVehicleLoadFailed(false);
        setError((current) =>
          current === "جزء من بياناتك ما اتحمّلش. جرّب تحديث الصفحة." ||
          current === "مقدرناش نحمّل بيانات العربية. جرّب تاني بعد شوية."
            ? null
            : current,
        );
      }
      return !(
        submissionsResult.error ||
        profileResult.error ||
        subscriptionResult.error
      );
    } catch (caughtError) {
      if (stale() || silent) return stale();
      console.error("vehicle_load_failed", errorCode(caughtError));
      setVehicleLoadFailed(true);
      setError("مقدرناش نحمّل بيانات العربية. جرّب تاني بعد شوية.");
      return false;
    } finally {
      if (!stale() && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  // Admin-driven transitions (document approve/reject with reason,
  // driver verified unlocking the subscription step) must appear
  // without a manual reload: a driver who just uploaded his license
  // and registration and stays on this page otherwise stares at
  // «قيد المراجعة» forever. Mirror the subscription card (#267):
  // visible-tab poll only while an admin decision is pending, plus
  // silent refresh on focus/visibility return in any state. Vehicle
  // pending alone does not poll — without a pending submission there
  // is nothing in the admin queue to decide.
  const awaitingAdmin =
    !isPreview &&
    identity.userId !== null &&
    (driverStatus === "pending_review" ||
      submissions.some((row) => row.status === "pending") ||
      (subscriptionActive !== true &&
        (subscriptionPendingProof || subscriptionCancelRequested)));
  // Shared poller (#939): 10s poll while awaiting admin, focus/
  // visibility/online refresh in any state, failure backoff with
  // jitter, zero requests offline/hidden; skipped while loading,
  // an action, or the vehicle form owns the page.
  usePolling(() => loadPage(true), {
    intervalMs: awaitingAdmin ? 10_000 : null,
    enabled: !isPreview && identity.userId !== null,
    refreshOnFocus: true,
    canRun: () =>
      !loadingRef.current &&
      actionLockRef.current === null &&
      !showVehicleFormRef.current,
  });

  // Cross-tab sign-out / account switch: clear the previous driver's
  // vehicle/submissions/form immediately, then reload as the live user.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    identityEpochRef.current += 1;
    actionLockRef.current = null;
    setSavingVehicle(false);
    setUploadingType(null);
    setIdentity({ userId: null, campusId: null });
    setVehicle(null);
    setSubmissions([]);
    setDriverStatus("");
    setStudentStatus(null);
    setSubscriptionActive(null);
    setSubscriptionPendingProof(false);
    setSubscriptionCancelRequested(false);
    setForm(createEmptyVehicleForm());
    setShowVehicleForm(false);
    setPendingReplaceType(null);
    confirmedReplaceRef.current = null;
    setError(null);
    setVehicleLoadFailed(false);
    void loadPage();
  });

  function openVehicleForm() {
    if (vehicle) {
      setForm({
        make: vehicle.make,
        model: vehicle.model,
        modelYear: String(vehicle.model_year),
        color: vehicle.color,
        plateNumber: vehicle.plate_number,
        seats: String(vehicle.max_passenger_seats),
        hasAc: vehicle.has_ac,
      });
    } else {
      setForm(createEmptyVehicleForm());
    }
    setShowVehicleForm(true);
  }

  // فرع التكرار بيلقط أي WRITE_CONFLICT، ورفض RLS (جلسة منتهية) أو غياب صف البروفايل (FK) بيقع في نفس الكود، فإعادة قراءة الصفوف بتبيّن السبب الحقيقي.
  // قراءة الجلسة الحية هنا آمنة عكس فحصها في catch: بعد WRITE_CONFLICT مؤكد من السيرفر وقراءات oracle ناجحة، الشبكة أكيد شغالة وnull معناه مفيش جلسة حية.
  async function classifyVehicleInsertConflict(
    driverId: string,
  ): Promise<string> {
    try {
      const db = getDb();
      if (!db) return "بيانات العربية مااتحفظتش. جرّب تاني.";

      const vehicleResult = await db
        .from("vehicles")
        .select("id")
        .eq("driver_id", driverId)
        .maybeSingle();

      if (vehicleResult.error) return "بيانات العربية مااتحفظتش. جرّب تاني.";
      if (vehicleResult.data)
        return "عندك عربية مسجّلة بالفعل — عدّل بياناتها بدل ما تضيف واحدة تانية.";

      const live = await getSessionUser();
      if (!live || live.id !== driverId)
        return "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.";

      const profileResult = await db
        .from("user_profiles")
        .select("user_id")
        .eq("user_id", driverId)
        .maybeSingle();

      if (profileResult.error) return "بيانات العربية مااتحفظتش. جرّب تاني.";
      return profileResult.data
        ? "بيانات العربية مااتحفظتش. جرّب تاني."
        : "محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.";
    } catch {
      return "بيانات العربية مااتحفظتش. جرّب تاني.";
    }
  }

  // One car per driver (Taha, 2026-12-10): the form adds the car when
  // there is none and edits it when there is. Editing identity fields
  // (make/model/year/color/plate) sends a verified car back to
  // «قيد المراجعة» server-side — the guard trigger enforces it, and the
  // driver re-uploads the registration for admin approval.
  async function handleSaveVehicle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId || actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    const releaseLock = () => {
      if (actionLockRef.current === token) actionLockRef.current = null;
    };
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;

    const modelYear = Number(normalizeDigits(form.modelYear));
    const seats = Number(form.seats);
    const maximumYear = new Date().getFullYear() + 1;

    // Validate the stripped values that will actually be stored: a
    // field of pure bidi/control marks is not a car identity.
    const cleanMake = stripInvisibleControls(form.make).trim();
    const cleanModel = stripInvisibleControls(form.model).trim();
    const cleanColor = stripInvisibleControls(form.color).trim();
    const cleanPlate = stripInvisibleControls(form.plateNumber).trim();
    if (!cleanMake || !cleanModel || !cleanColor || !cleanPlate) {
      setError("كمّل كل بيانات العربية الأول.");
      releaseLock();
      return;
    }

    if (
      !Number.isInteger(modelYear) ||
      modelYear < 1980 ||
      modelYear > maximumYear
    ) {
      setError("اكتب سنة صنع صحيحة، من ١٩٨٠ لحد موديل السنة الجاية.");
      releaseLock();
      return;
    }

    if (!Number.isInteger(seats) || seats < 1 || seats > 6) {
      setError("عدد الأماكن لازم يكون من ١ لـ ٦.");
      releaseLock();
      return;
    }

    setSavingVehicle(true);
    setError(null);

    // Bidi/control marks in make/model/color/plate visually spoof
    // the car identity riders and admin read; strip at write (this
    // payload feeds both insert and update), DB CHECK behind it
    // (migration 20261221010000).
    const payload = {
      make: cleanMake,
      model: cleanModel,
      model_year: modelYear,
      color: cleanColor,
      plate_number: cleanPlate,
      max_passenger_seats: seats,
      has_ac: form.hasAc,
    };

    // Identity change or seats INCREASE sends a verified car back to
    // review (guard_vehicle_write); seats decrease keeps verification.
    const identityChanged =
      vehicle !== null &&
      (payload.make !== vehicle.make ||
        payload.model !== vehicle.model ||
        payload.model_year !== vehicle.model_year ||
        payload.color !== vehicle.color ||
        payload.plate_number !== vehicle.plate_number ||
        payload.max_passenger_seats > vehicle.max_passenger_seats);
    // Document identity (guard_vehicle_write 20261217150000): changing
    // make/model/year/color/plate — or adding the car — expires any
    // pending vehicle_registration submission server-side, since the
    // uploaded document shows the old identity. Seats-only increase
    // re-pends the car but keeps the pending submission.
    const docIdentityChanged =
      vehicle === null ||
      payload.make !== vehicle.make ||
      payload.model !== vehicle.model ||
      payload.model_year !== vehicle.model_year ||
      payload.color !== vehicle.color ||
      payload.plate_number !== vehicle.plate_number;
    const wasVerified = vehicle?.verification_status === "verified";

    try {
      let savedVehicle: VehicleRow;

      if (isPreview) {
        savedVehicle = {
          id: vehicle?.id ?? `preview-vehicle-${Date.now()}`,
          driver_id: userId,
          ...payload,
          verification_status:
            identityChanged && wasVerified
              ? "pending"
              : (vehicle?.verification_status ?? "pending"),
        } as VehicleRow;
      } else {
        const db = getDb();
        if (!db) throw new Error("Database unavailable");

        if (vehicle) {
          const result = await db
            .from("vehicles")
            .update(payload)
            .eq("id", vehicle.id)
            .eq("driver_id", userId)
            .select("*");

          if (result.error) throw result.error;
          // التحديث مابيرجعش error مع صفر صفوف (RLS: الجلسة انتهت أو الحساب اتغيّر)، وده كان بيظهر نجاح كاذب أو الرسالة العامة اللي بتلم البيانات.
          if (!result.data || result.data.length !== 1)
            throw new Error("vehicle update matched 0 rows");
          savedVehicle = result.data[0] as unknown as VehicleRow;
        } else {
          const result = await db
            .from("vehicles")
            .insert({ driver_id: userId, ...payload })
            .select("*")
            .single();

          if (result.error) {
            // Unique index (one car per driver) surfaces as WRITE_CONFLICT.
            const insErr = result.error as { code?: string; message?: string };
            if (
              insErr.code === "23505" ||
              insErr.code === "WRITE_CONFLICT" ||
              /duplicate|unique|conflict/i.test(insErr.message ?? "")
            ) {
              const message = await classifyVehicleInsertConflict(userId);
              if (!stale()) setError(message);
              return;
            }
            throw result.error;
          }
          savedVehicle = result.data as unknown as VehicleRow;
        }
      }

      if (stale()) return;
      setVehicle(savedVehicle);
      if (!isPreview && docIdentityChanged) {
        // Mirror the server-side expiry so the journey step and the
        // submission badge stop claiming «قيد المراجعة» for a
        // document that no longer matches the car.
        setSubmissions((rows) =>
          rows.map((row) =>
            row.submission_type === "vehicle_registration" &&
            row.status === "pending"
              ? { ...row, status: "expired" }
              : row,
          ),
        );
      }
      setForm(createEmptyVehicleForm());
      setShowVehicleForm(false);
      toast.success(
        !vehicle
          ? "اتضافت عربيتك. ارفع رخصة العربية تحت عشان نراجعها على البيانات دي ونوثّقها."
          : identityChanged && (wasVerified || docIdentityChanged)
            ? "اتحفظت التعديلات. عشان غيّرت بيانات العربية الأساسية، رجعت قيد المراجعة — ارفع رخصة العربية من جديد تحت عشان تتأكد."
            : wasVerified
              ? "اتحفظت بيانات عربيتك، وحالة توثيقها زي ما هي."
              : "اتحفظت بيانات عربيتك.",
      );
    } catch (caughtError) {
      console.error("vehicle_save_failed", errorCode(caughtError));
      if (stale()) return;
      const rawMessage =
        caughtError instanceof Error
          ? caughtError.message
          : typeof caughtError === "object" &&
              caughtError !== null &&
              "message" in caughtError
            ? String((caughtError as { message?: unknown }).message ?? "")
            : "";
      if (/vehicle update matched 0 rows/.test(rawMessage)) {
        setError("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
      } else if (/seats_below_active_trip/.test(rawMessage)) {
        // guard_vehicle_write (20261217050000): a live trip already
        // offers more rider seats than the reduced count.
        setError(
          "عندك رحلة شغالة بعدد أماكن أكبر من اللي اخترته. خلّي عدد الأماكن زي ما هو لحد ما الرحلة تخلص، أو قلّله بعدها.",
        );
      } else {
        setError("بيانات العربية مااتحفظتش. اتأكد من البيانات وجرّب تاني.");
      }
    } finally {
      releaseLock();
      if (!stale()) setSavingVehicle(false);
    }
  }

  // Oracle classifier for the submission-insert duplicate branch (PR #56
  // pattern, same shape as classifyVehicleInsertConflict above): the branch
  // matches ANY WRITE_CONFLICT, but RLS rejection on session expiry and the
  // FK failure for a missing profile row fold into the same code. Re-read the
  // pending row: a real duplicate (two tabs racing the pre-check) returns it;
  // expiry returns 0 rows under RLS (select_own_or_admin) — so split by the
  // live session, read only after this successful oracle round-trip (PR #52
  // rule); same live id + no row → check the profile row: missing means the
  // insert failed FK (onboarding unfinished), exists means neutral retry.
  async function classifySubmissionInsertConflict(
    userId: string,
    submissionType: DocumentType,
  ): Promise<string> {
    try {
      const db = getDb();
      if (!db) return "مقدرناش نسجّل المستند. جرّب تاني.";
      const oracle = await db
        .from("verification_submissions")
        .select("id")
        .eq("user_id", userId)
        .eq("submission_type", submissionType)
        .eq("status", "pending")
        .limit(1);
      if (oracle.error) return "مقدرناش نسجّل المستند. جرّب تاني.";
      if (oracle.data && oracle.data.length > 0)
        return "عندك مستند من نفس النوع قيد المراجعة بالفعل. استنّى نتيجة المراجعة — ولو اترفض هتقدر ترفع واحد جديد.";
      const live = await getSessionUser();
      if (!live || live.id !== userId)
        return "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.";
      const profileResult = await db
        .from("user_profiles")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (profileResult.error) return "مقدرناش نسجّل المستند. جرّب تاني.";
      return profileResult.data
        ? "مقدرناش نسجّل المستند. جرّب تاني."
        : "محتاجين نعرف الجامعة وحسابك الأول. كمّل خطوة التعريف وبعدين ارجع هنا.";
    } catch {
      return "مقدرناش نسجّل المستند. جرّب تاني.";
    }
  }

  async function handleDocumentSelected(
    submissionType: DocumentType,
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    // Reset unconditionally (every other upload site's pattern): the
    // captured File stays valid, and a kept value makes re-picking the
    // same document fire no change event — the !userId early return
    // below and an identity switch mid-upload (finally's reset is
    // stale-gated with setUploadingType) both left exactly that dead
    // button with no feedback.
    input.value = "";
    if (!file || !userId) return;
    if (actionLockRef.current) return;
    const token = Symbol();
    actionLockRef.current = token;
    const releaseLock = () => {
      if (actionLockRef.current === token) actionLockRef.current = null;
    };
    const epoch = identityEpochRef.current;
    const stale = () => epoch !== identityEpochRef.current;

    // Round 13: same 10MB guard as the student-ID upload (was unchecked here).
    if (file.size > 10 * 1024 * 1024) {
      setError("الملف كبير. اختار ملف ١٠ ميجا أو أقل.");
      releaseLock();
      return;
    }
    if (!isAllowedUploadFile(file, DOCUMENT_MIME_TYPES)) {
      setError(
        "نوع الملف ده مش مدعوم. ارفع صورة JPG أو PNG أو WebP أو HEIC، أو ملف PDF.",
      );
      releaseLock();
      return;
    }

    setUploadingType(submissionType);
    setUploadStage(null);
    setError(null);

    // Random suffix: two concurrent same-millisecond uploads must never
    // share a key, or an orphan cleanup could delete the other's live file.
    // Provisional key: a PNG encode-fallback upload lands under a
    // truthful .png key instead — record/clean up the actual key.
    let objectKey = verificationObjectKey(userId, submissionType, file);

    let stage: "upload" | "insert" | "profile" = "upload";

    try {
      const payload = {
        user_id: userId,
        submission_type: submissionType,
        s3_object_key: objectKey,
        extracted_metadata: {
          original_file_name: file.name,
          mime_type: resolvedUploadMimeType(file) || "image/jpeg",
          size_bytes: file.size,
        },
        status: "pending",
      };

      let savedSubmission: SubmissionRow;
      // The stored status after the update — the guard trigger silently
      // reverts a verified driver's flip to pending_review, so the page must
      // show the value that actually landed, never assume the flip did.
      let storedDriverStatus = "pending_review";

      if (isPreview) {
        savedSubmission = {
          id: `preview-submission-${Date.now()}`,
          user_id: userId,
          submission_type: submissionType,
          s3_object_key: objectKey,
          status: "pending",
          created_at: new Date().toISOString(),
        } as SubmissionRow;
      } else {
        const db = getDb();
        if (!db) throw new Error("Database unavailable");

        // Taha's rule (2026-12-10): one ACTIVE request per document type —
        // a replacement is possible only after the admin rejects the
        // pending one. Pre-check before uploading (DB index is backstop).
        const { data: pendingRows } = await db
          .from("verification_submissions")
          .select("id")
          .eq("user_id", userId)
          .eq("submission_type", submissionType)
          .eq("status", "pending")
          .limit(1);

        if (pendingRows && pendingRows.length > 0) {
          if (!stale())
            setError(
              "عندك مستند من نفس النوع قيد المراجعة بالفعل. استنّى نتيجة المراجعة — ولو اترفض هتقدر ترفع واحد جديد.",
            );
          return;
        }
        // Identity changed during the pre-check: never upload the previous
        // account's document from the new account's session.
        if (stale()) return;

        const uploaded = await uploadVerificationFile(file, objectKey, {
          onStage: setUploadStage,
          onActualKey: (key) => { objectKey = key; },
        });
        objectKey = uploaded.key;
        // Payload was built before the upload; point it at the object
        // that actually landed (key + truthful mime/size).
        payload.s3_object_key = uploaded.key;
        payload.extracted_metadata.mime_type = uploaded.mimeType;
        payload.extracted_metadata.size_bytes = uploaded.sizeBytes;
        setUploadStage(null);
        // Identity changed mid-upload: abort before the DB write so the
        // previous account's file is never registered under a live session
        // that is no longer theirs. The orphaned object stays under the
        // previous account's prefix (no cross-account storage cleanup).
        if (stale()) return;
        stage = "insert";

        const insertResult = await db
          .from("verification_submissions")
          .insert(payload)
          .select("*")
          .single();

        // Set by the lost-response oracle below when a failed-looking insert
        // actually landed (PR #96 shape). Declared here so the flip block
        // below can use it as the saved row.
        let landedSubmission: SubmissionRow | null = null;

        if (insertResult.error) {
          // The Data API surfaces the unique-index violation as
          // WRITE_CONFLICT (no SQLSTATE), so match code + message.
          const insErr = insertResult.error as { code?: string; message?: string };
          if (
            insErr.code === "23505" ||
            insErr.code === "WRITE_CONFLICT" ||
            /duplicate|unique|conflict/i.test(insErr.message ?? "")
          ) {
            // No submission row references this new key, so the just-uploaded
            // file is orphaned — clean it up best-effort.
            if (!stale()) {
              void deleteVerificationFile(objectKey);
              setError(
                await classifySubmissionInsertConflict(userId, submissionType),
              );
            }
            return;
          }
          // Lost-response oracle (PR #135/#136 pattern): a transient network
          // failure can lose the insert response AFTER the row committed
          // (PR #96 shape: {error, data: null, status: 0}), so a bare
          // `throw` would show «مقدرناش نسجّل المستند» although the
          // submission IS pending, and skip the driver_status flip below.
          // The duplicate branch above is proven safe (entering it proves
          // the server rejected this insert), so the oracle only runs here.
          // The file itself needs no guarding: POST /api/delete-object
          // refuses a referenced key with 409 — the oracle is for the
          // message + flip + local state, not the file. Comparing
          // s3_object_key is what distinguishes this attempt's row from
          // another tab's (the pre-check + one-pending index allow at most
          // one pending row per type, and the key is random-suffixed).
          const oracle = await db
            .from("verification_submissions")
            .select("*")
            .eq("user_id", userId)
            .eq("submission_type", submissionType)
            .eq("status", "pending")
            .limit(1);
          const landedRow = (
            oracle.data as unknown as Array<SubmissionRow> | null
          )?.find((row) => row.s3_object_key === objectKey);
          if (landedRow) {
            // The insert landed; fall through to the profile flip + success
            // feedback below instead of throwing.
            landedSubmission = landedRow;
          } else {
            throw insertResult.error;
          }
        }

        stage = "profile";

        // Submission row is the previous account's and correct in the DB;
        // do not flip status or touch state from the new account's session.
        if (stale()) return;

        const profileResult = await db
          .from("user_profiles")
          .update({ driver_status: "pending_review" })
          .eq("user_id", userId)
          .select("driver_status");

        if (profileResult.error) throw profileResult.error;
        // Same 0-row trap as the other guards: a bare update returns no
        // error when it matches 0 rows. And .select() returns the
        // post-trigger stored value — for a verified driver the guard
        // reverts the flip, so this is the truth, not "pending_review".
        const profileRows = profileResult.data as Array<{
          driver_status?: string;
        }> | null;
        if (!profileRows || profileRows.length === 0) {
          throw new Error("driver_status update matched 0 rows");
        }
        storedDriverStatus =
          profileRows[0]?.driver_status ?? "pending_review";
        // Either the insert returned its row, or the oracle above proved it
        // landed despite the lost response — one of the two is always set
        // when execution reaches here.
        savedSubmission =
          (insertResult.data as unknown as SubmissionRow | null) ??
          (landedSubmission as SubmissionRow);
      }

      if (stale()) return;
      setSubmissions((current) => [savedSubmission, ...current]);
      setDriverStatus(storedDriverStatus);
      toast.success(
        storedDriverStatus === "verified"
          ? "اترفع المستند واتسجّل للمراجعة، وحسابك لسه موثّق — مش محتاج تستنى."
          : "اترفع المستند واتسجّل للمراجعة. هنبلغك أول ما الإدارة تراجعه.",
      );
    } catch (caughtError) {
      console.error("vehicle_document_upload_failed", errorCode(caughtError));
      if (stale()) return;
      const err = caughtError as { code?: unknown; message?: unknown } | null;
      const details =
        typeof err?.message === "string" ? err.message.toLowerCase() : "";
      if (stage === "profile") {
        setError(
          "المستند اترفع واتسجّل للمراجعة، بس معرفناش نحدّث حالة التوثيق. حدّث الصفحة واتأكد — ولو لقيته قيد المراجعة، مفيش حاجة محتاجة منك.",
        );
      } else {
        if (stage === "insert") {
          // The insert failed, so the just-uploaded file is orphaned — clean
          // it up best-effort (never on profile-stage: the row exists there).
          void deleteVerificationFile(objectKey);
        }
        if (
          stage === "upload" &&
          /upload_url_failed:(401|403)/.test(details)
        ) {
          setError(
            "انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.",
          );
        } else {
          setError("مقدرناش نسجّل المستند. جرّب تاني.");
        }
      }
    } finally {
      releaseLock();
      if (!stale()) setUploadingType(null);
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-full bg-[var(--fs-bg)] text-[14px] leading-relaxed text-[var(--fs-text)]"
      data-campus-id={identity.campusId ?? ""}
      aria-labelledby="driver-vehicles-heading"
    >
      <div className="mx-auto flex max-w-[430px] flex-col gap-6 px-4 pb-28 pt-6">
        <header className="fs-rise px-1">
          <p className="fs-eyebrow">فير شير للسائقين</p>
          <h1 id="driver-vehicles-heading" className="mt-3 text-[26px] font-bold leading-[1.35]">عربيتي وتوثيقي</h1>
          <p className="mt-1.5 max-w-[320px] text-sm leading-6 text-[var(--fs-text-muted)]">
            {driverStatus === "verified" && studentStatus === "verified" && vehicle?.verification_status === "verified" && subscriptionActive === true
              ? "حسابك مفعّل — انشر رحلات بعربيتك واكسب كاش، ١٠٠٪ ليك من غير أي نسبة. من هنا تدير بيانات عربيتك ومستنداتك."
              : "وثّق عربيتك ورخصتك وفعّل الاشتراك الشهري، وبعدها انشر رحلات بعربيتك واكسب كاش — ١٠٠٪ ليك، من غير أي نسبة."}
          </p>
        </header>

        {driverStatus === "none" ? (
          <div className="fs-card rounded-[20px] p-5 text-sm leading-6 text-[var(--fs-text)]">
            <p className="text-[16px] font-bold">دي صفحة التقديم كسائق — مش إدارة سائقين بس</p>
            <p className="mt-1">
              لو عندك عربية وعايز توصّل زمايلك وتكسب: ضيف عربيتك وارفع رخصة
              القيادة ورخصة العربية، وطلبك هيروح لمراجعة الإدارة شخصيًا.
              بعد موافقة الإدارة على توثيقك كسائق وتوثيق عربيتك، ومع حساب طالب موثّق، اشترك بـ٢٠٠ جنيه للشهر الميلادي إنستاباي وارفع صورة
              التحويل، وأول ما يتأكد الاستلام حسابك هيتفعّل وتنشر رحلات
              بعربيتك وقت ما تكون طالع من الجامعة وتكسب كاش. ١٠٠٪ ليك —
              من غير أي نسبة، والأجرة بتاخدها كاش من الركاب لما توصلهم.
              وبعد التفعيل تقدر تلغي في أي وقت وتسترد باقي الشهر بالنسبة والتناسب بما فيه يوم الإلغاء (والشهر الجاي المدفوع مقدمًا بيرجع كامل)، والاشتراك من جديد بيفتح بعد ما الاسترداد يخلص.
            </p>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-[20px] border border-[var(--fs-danger-alert-border)] bg-[var(--fs-danger-alert-bg)] p-4 text-sm font-bold text-[var(--fs-danger)]"
          >
            {error}
          </div>
        ) : null}


        {loading ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            aria-label="بنجهّز بيانات عربيتك…"
          >
            {/* Same stack as the route skeleton (#1391), fs-skeleton
                shimmer instead of the older pulse blocks. */}
            <div aria-hidden="true" className="space-y-3">
              <div className="fs-skeleton h-36 w-full !rounded-[20px]" />
              <div className="fs-skeleton h-44 w-full !rounded-[20px]" />
              <div className="fs-skeleton h-28 w-full !rounded-[20px]" />
            </div>
          </div>
        ) : !userId ? (
          <FsGuestGate
            icon={Car}
            title="سجّل دخول عشان تضيف عربيتك"
            sub="وثّق عربيتك ورخصتك وفعّل الاشتراك الشهري، وبعدها انشر رحلات بعربيتك واكسب كاش — ١٠٠٪ ليك، من غير أي نسبة."
            ctaLabel="تسجيل الدخول أو إنشاء حساب"
            ctaHref="/auth?mode=signin&redirect=/driver/vehicles"
            previewTitle="إيه اللي محتاجه عشان تبدأ؟"
            rows={[
              {
                icon: IdCard,
                title: "حساب طالب موثّق",
                sub: "بحساب Google الجامعي (@hu.edu.eg) بيتفعّل فورًا، أو بإيميل وكلمة سر مع رفع إثبات طالب ومراجعة يدوية.",
              },
              {
                icon: BadgeCheck,
                title: "رخصة القيادة ورخصة العربية",
                sub: "بترفعهم هنا صورة واضحة أو ملف PDF، والإدارة بتراجعهم يدويًا قبل التفعيل.",
              },
              {
                icon: Wallet,
                title: "الأجرة كلها ليك، من غير نسبة",
                sub: "اشتراك ثابت ٢٠٠ جنيه للشهر الميلادي بس، انشر رحلات بعربيتك واكسب كاش — ١٠٠٪ ليك.",
              },
            ]}
          />
        ) : (
          <>
            <DriverJourney
              vehicle={vehicle}
              submissions={submissions}
              driverStatus={driverStatus}
              studentStatus={studentStatus}
              subscriptionActive={subscriptionActive}
              subscriptionPendingProof={subscriptionPendingProof}
              subscriptionCancelRequested={subscriptionCancelRequested}
            />
            {/* Gemini Hydrogen round 1: verified car + inactive
                subscription -> activation card right under the
                checklist, not buried under the car/doc cards. */}
            {driverStatus === "verified" &&
            !isPreview &&
            subscriptionActive === false &&
            // Pitch only when he can publish; pending-proof/cancel
            // status stays visible regardless (he already paid).
            (subscriptionPendingProof ||
              subscriptionCancelRequested ||
              subscriptionStepGate(
                driverStatus,
                studentStatus,
                vehicle?.verification_status ?? null,
              ) === "open") ? (
              <section aria-labelledby="driver-subscription-heading" className="fs-card rounded-[20px] p-5">
                <div className="flex items-center gap-3">
                  <span className="fs-icon-tile">
                    <Wallet className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <h2 id="driver-subscription-heading" className="block text-[16px] font-bold text-[var(--fs-text)]">
                      {subscriptionPendingProof
                        ? "إثبات دفعك قيد المراجعة"
                        : subscriptionCancelRequested
                          ? "طلب إلغاء اشتراكك قيد المراجعة"
                          : "فعّل اشتراكك عشان تنزّل رحلاتك"}
                    </h2>
                    <span className="mt-0.5 block text-sm leading-6 text-[var(--fs-text-muted)]">
                      {subscriptionPendingProof
                        ? "دفعت ورفعت الإيصال — أول ما الإدارة تأكد الاستلام اشتراكك هيشتغل وتنزّل رحلاتك. متدفعش تاني."
                        : subscriptionCancelRequested
                          ? "هنرجّع لك باقي الشهر على إنستاباي، والاشتراك من جديد بيفتح بعد ما الاسترداد يخلص."
                          : "٢٠٠ جنيه للشهر الميلادي بس — انشر رحلات بعربيتك واكسب كاش، ١٠٠٪ ليك من غير أي نسبة."}
                    </span>
                  </span>
                </div>
                <Link
                  href="/driver/subscription"
                  className="tap mt-4 flex h-[52px] items-center justify-center rounded-2xl bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-shadow-btn)] px-4 font-bold text-[var(--fs-on-brand)] transition active:scale-[0.985]"
                >
                  {subscriptionPendingProof || subscriptionCancelRequested
                    ? "شوف حالة الاشتراك"
                    : "فعّل الاشتراك بـ ٢٠٠ جنيه"}
                </Link>
              </section>
            ) : null}
            <section aria-labelledby="driver-vehicle-heading" className="fs-rise fs-rise-2 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 id="driver-vehicle-heading" className="text-[20px] font-bold leading-[1.4] text-[var(--fs-text)]">
                    عربيتي
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--fs-text-muted)]">
                    {vehicle
                      ? vehicle.verification_status === "verified"
                        ? "دي العربية اللي بتشتغل بيها في مشاويرك"
                        : vehicle.verification_status === "rejected"
                          ? "دي العربية المسجلة على حسابك — عدّل بياناتها وارفع رخصتها تاني عشان تتفعّل"
                          : "دي العربية المسجلة على حسابك — نشر الرحلات بيفتح بعد توثيقها"
                      : "ضيف عربيتك عشان تبدأ"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={vehicleLoadFailed && !vehicle}
                  aria-expanded={showVehicleForm}
                  aria-controls={showVehicleForm ? "vehicle-form" : undefined}
                  className={secondaryButtonClassName}
                  onClick={() =>
                    showVehicleForm
                      ? setShowVehicleForm(false)
                      : openVehicleForm()
                  }
                >
                  {showVehicleForm
                    ? "اقفل"
                    : vehicle
                      ? "تعديل البيانات"
                      : "+ ضيف عربيتك"}
                </button>
              </div>

              {showVehicleForm ? (
                <form
                  id="vehicle-form"
                  aria-labelledby="vehicle-form-heading"
                  aria-busy={savingVehicle || undefined}
                  onSubmit={handleSaveVehicle}
                  className="fs-card flex flex-col gap-3 rounded-[20px] p-5"
                >
                  <div>
                    <h3 id="vehicle-form-heading" className="text-[16px] font-bold text-[var(--fs-text)]">
                      {vehicle ? "عدّل بيانات عربيتك" : "بيانات عربيتك"}
                    </h3>
                    <p className="mt-0.5 text-sm leading-6 text-[var(--fs-text-muted)]">
                      اكتب البيانات زي ما هي في الرخصة.
                      {vehicle?.verification_status === "verified"
                        ? " لو غيّرت الماركة أو الموديل أو سنة الصنع أو اللون أو اللوحة، أو زوّدت عدد الأماكن، العربية هترجع قيد المراجعة — وارفع رخصة العربية من جديد بعدها."
                        : ""}
                      {vehicle
                        ? " ومش هينفع تقلّل عدد الأماكن عن إجمالي أماكن رحلة شغالة حاليًا، ومش هيتحفظ طول ما الرحلة شغالة."
                        : ""}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
                      الماركة
                      <input
                        className={inputClassName}
                        disabled={savingVehicle}
                        value={form.make}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            // Cap by code points (DB char_length
                            // <= 60), not maxLength's UTF-16
                            // units. IME composition left alone;
                            // capped on composition end below.
                            make: (event.nativeEvent as InputEvent)
                              .isComposing
                              ? event.target.value
                              : capCodePoints(event.target.value, 60),
                          }))
                        }
                        onCompositionEnd={(event) =>
                          setForm((current) => ({
                            ...current,
                            make: capCodePoints(
                              event.currentTarget.value,
                              60,
                            ),
                          }))
                        }
                        placeholder="Hyundai"
                        dir="auto"
                        autoComplete="off"
                      />
                    </label>
                    <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
                      الموديل
                      <input
                        className={inputClassName}
                        disabled={savingVehicle}
                        value={form.model}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            // Cap by code points (DB char_length
                            // <= 60), not maxLength's UTF-16
                            // units. IME composition left alone;
                            // capped on composition end below.
                            model: (event.nativeEvent as InputEvent)
                              .isComposing
                              ? event.target.value
                              : capCodePoints(event.target.value, 60),
                          }))
                        }
                        onCompositionEnd={(event) =>
                          setForm((current) => ({
                            ...current,
                            model: capCodePoints(
                              event.currentTarget.value,
                              60,
                            ),
                          }))
                        }
                        placeholder="Elantra"
                        dir="auto"
                        autoComplete="off"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
                      سنة الصنع
                      {/* Text + inputMode, not type="number": number inputs sanitize
                          Arabic-Indic digits (٢٠٢٢) to empty before onChange sees
                          them. Same pattern as the meetup PIN; range checked in JS. */}
                      <input
                        className={inputClassName}
                        inputMode="numeric"
                        disabled={savingVehicle}
                        value={form.modelYear}
                        autoComplete="off"
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            modelYear: normalizeDigits(event.target.value),
                          }))
                        }
                      />
                    </label>
                    <label className="flex min-w-0 flex-col gap-1.5 text-sm font-bold">
                      اللون
                      <input
                        className={inputClassName}
                        disabled={savingVehicle}
                        value={form.color}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            // Cap by code points (DB char_length
                            // <= 60), not maxLength's UTF-16
                            // units. IME composition left alone;
                            // capped on composition end below.
                            color: (event.nativeEvent as InputEvent)
                              .isComposing
                              ? event.target.value
                              : capCodePoints(event.target.value, 60),
                          }))
                        }
                        onCompositionEnd={(event) =>
                          setForm((current) => ({
                            ...current,
                            color: capCodePoints(
                              event.currentTarget.value,
                              60,
                            ),
                          }))
                        }
                        autoComplete="off"
                        placeholder="فضي"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-1.5 text-sm font-bold">
                    رقم اللوحة
                    <input
                      className={inputClassName}
                      disabled={savingVehicle}
                      value={form.plateNumber}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          // Cap by code points (DB char_length
                          // <= 30), not maxLength's UTF-16
                          // units. IME composition left alone;
                          // capped on composition end below.
                          plateNumber: (event.nativeEvent as InputEvent)
                            .isComposing
                            ? event.target.value
                            : capCodePoints(event.target.value, 30),
                        }))
                      }
                      onCompositionEnd={(event) =>
                        setForm((current) => ({
                          ...current,
                          plateNumber: capCodePoints(
                            event.currentTarget.value,
                            30,
                          ),
                        }))
                      }
                      autoComplete="off"
                      placeholder="أ ب ج ١٢٣"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5 text-sm font-bold">
                    أماكن الركاب المتاحة
                    <select
                      className={inputClassName}
                      disabled={savingVehicle}
                      value={form.seats}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          seats: event.target.value,
                        }))
                      }
                    >
                      {[1, 2, 3, 4, 5, 6].map((seats) => (
                        <option key={seats} value={seats}>
                          {seats === 1
                            ? "مكان واحد"
                            : seats === 2
                              ? "مكانين"
                              : `${numberFormatter.format(seats)} أماكن`}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex h-11 items-center justify-between gap-4 rounded-xl border border-[var(--fs-border-subtle)] bg-[var(--fs-surface-2)] px-3 text-sm font-bold">
                    <span>العربية فيها تكييف</span>
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-[var(--fs-brand)]"
                      disabled={savingVehicle}
                      checked={form.hasAc}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          hasAc: event.target.checked,
                        }))
                      }
                    />
                  </label>

                  <button
                    type="submit"
                    className={`${primaryButtonClassName} w-full`}
                    disabled={savingVehicle || uploadingType !== null}
                    aria-busy={savingVehicle || undefined}
                  >
                    {savingVehicle ? "بنحفظ…" : vehicle ? "احفظ التعديلات" : "ضيف العربية"}
                  </button>
                </form>
              ) : null}

              {!vehicle ? (
                <div className="fs-card rounded-[20px] p-5 text-center">
                  <p className="text-[16px] font-bold text-[var(--fs-text)]">
                    لسه مضفتش عربيتك
                  </p>
                  <p className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]">
                    {vehicleLoadFailed
                      ? "بيانات عربيتك ما اتحمّلتش، فمش هنقدر نضيف أو نعدّل دلوقتي. حدّث الصفحة وجرّب تاني."
                      : "دوس على «+ ضيف عربيتك» وابدأ جهّز حسابك كسائق."}
                  </p>
                </div>
              ) : (
                <article className="fs-card flex flex-col gap-3 rounded-[20px] p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-[16px] font-bold text-[var(--fs-text)]">
                        {vehicle.make} {vehicle.model}
                      </h3>
                      <p className="mt-1 text-[12px] tabular-nums text-[var(--fs-text-muted)]">
                        موديل {numberFormatter.format(vehicle.model_year)} · {vehicle.color}
                      </p>
                    </div>
                    <VehicleStatusBadge
                      status={String(vehicle.verification_status)}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <span
                      className="fs-plate"
                      role="img"
                      aria-label={`لوحة ${vehicle.plate_number}`}
                    >
                      <span className="fs-plate-top">
                        <span>مصر</span>
                        <span dir="ltr">EGYPT</span>
                      </span>
                      <span dir="ltr" className="fs-plate-body tabular-nums">{vehicle.plate_number}</span>
                    </span>
                    <span className="fs-pill fs-pill-mute">
                      <Users className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                      {vehicle.max_passenger_seats === 1
                        ? "مكان واحد للركاب"
                        : vehicle.max_passenger_seats === 2
                          ? "مكانين للركاب"
                          : `${numberFormatter.format(vehicle.max_passenger_seats)} أماكن للركاب`}
                    </span>
                    <span className="fs-pill fs-pill-mute">
                      <Snowflake className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                      {vehicle.has_ac ? "تكييف شغال" : "من غير تكييف"}
                    </span>
                  </div>
                </article>
              )}
            </section>

            {(() => {
              // Registration approved before the car existed (or before an
              // identity edit): the car itself is NOT verified by that old
              // approval — a fresh registration upload is the only path.
              if (!vehicle || vehicle.verification_status === "verified") {
                return null;
              }
              const latestRegistration = submissions.find(
                (submission) =>
                  submission.submission_type === "vehicle_registration",
              );
              if (latestRegistration?.status !== "approved") {
                return null;
              }
              return (
                <div className="rounded-[20px] border border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] p-4 text-[var(--fs-amber-text)]">
                  <p className="font-bold">
                    رخصة العربية اتوافق عليها قبل كده، لكن العربية نفسها لسه
                    مش موثّقة.
                  </p>
                  <p className="mt-1 text-sm">
                    ارفع رخصة العربية تاني تحت عشان نراجعها على بيانات
                    العربية الحالية.
                  </p>
                </div>
              );
            })()}

            <section aria-labelledby="driver-verification-heading" className="flex flex-col gap-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="driver-verification-heading" className="text-[20px] font-bold leading-[1.4] text-[var(--fs-text)]">
                    توثيق السائق
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--fs-text-muted)]">
                    ارفع المستندين صورة واضحة أو ملف PDF عشان نراجع حسابك.
                  </p>
                </div>
                <span className={`fs-c-pill shrink-0 ${driverStatus === "verified" ? "fs-c-pill-teal" : driverStatus === "rejected" ? "fs-c-pill-danger" : "fs-c-pill-amber"}`}>
                  {driverStatusLabel(driverStatus)}
                </span>
              </div>

              {DOCUMENT_TYPES.map((document) => {
                const latest = submissions.find(
                  (submission) =>
                    submission.submission_type === document.type,
                );
                const isUploading = uploadingType === document.type;
                // Taha's one-active-request rule blocks replacing a pending
                // submission (the pre-check in handleDocumentSelected stays
                // the backstop); preview skips the pre-check, so it keeps
                // the demo working.
                const pendingLocked =
                  latest?.status === "pending" && !isPreview;

                return (
                  <div
                    key={document.type}
                    className="fs-card flex flex-col gap-3 rounded-[20px] p-4"
                  >
                    {latest?.status !== "approved" ? (
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="text-[16px] font-bold text-[var(--fs-text)]">
                          {document.title}
                        </h3>
                        <p className="mt-1 text-sm leading-6 text-[var(--fs-text-muted)]">
                          {document.description}
                        </p>
                      </div>
                      {latest ? (
                        <SubmissionStatusBadge
                          status={String(latest.status)}
                        />
                      ) : null}
                    </div>
                    ) : null}

                    {/* Round 13: native file input renders its button in the
                        browser's UI language; hide it and use an Arabic
                        label button instead (same pattern as /profile). */}
                    <input
                      id={`driver-doc-${document.type}`}
                      type="file"
                      accept={DOCUMENT_ACCEPT}
                      // No capture="environment": on phones it forces the
                      // live camera and blocks choosing an existing gallery
                      // photo or a PDF scan, which accept (and manual admin
                      // review) explicitly allow.
                      disabled={uploadingType !== null || savingVehicle || pendingLocked}
                      onClick={(event) => {
                        // Keyboard activation (Enter/Space on the focused
                        // input) never fires the label click below, so
                        // the approved-document guard lives here too.
                        // The one click after an explicit sheet
                        // confirmation carries the one-shot pass.
                        if (confirmedReplaceRef.current === document.type) {
                          confirmedReplaceRef.current = null;
                          return;
                        }
                        if (latest?.status === "approved") {
                          event.preventDefault();
                          setPendingReplaceType(document.type);
                        }
                      }}
                      onChange={(event) =>
                        void handleDocumentSelected(document.type, event)
                      }
                      className="peer sr-only"
                    />
                    <label
                      htmlFor={`driver-doc-${document.type}`}
                      onClick={(event) => {
                        // Gemini Hydrogen round 1: an approved document
                        // must not be replaced by an accidental tap —
                        // confirm before the file picker opens (#943:
                        // in-brand sheet; cancel = zero change, confirm
                        // opens the same picker/upload path).
                        if (latest?.status === "approved") {
                          event.preventDefault();
                          setPendingReplaceType(document.type);
                        }
                      }}
                      className={`tap flex w-full ${
                        latest?.status === "approved"
                          ? "min-h-[52px] flex-row items-center justify-between gap-3 rounded-2xl border border-[var(--fs-success-border)] bg-[var(--fs-success-bg)] px-4 py-2.5 text-sm font-bold text-[var(--fs-success-text)]"
                          : "fs-doc-drop min-h-[76px] flex-col"
                      } ${
                        pendingLocked || savingVehicle || uploadingType !== null
                          ? "pointer-events-none cursor-not-allowed opacity-50"
                          : "cursor-pointer"
                      } items-center justify-center gap-1.5 rounded-2xl px-4 py-3 text-sm font-bold text-[var(--fs-brand-text)] peer-focus-visible:outline-none peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--fs-brand-text)] active:scale-[0.985]`}
                    >
                      {latest?.status === "approved" ? (
                        <>
                          <span className="flex items-center gap-2">
                            <Check className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
                            {document.title} — مقبول
                          </span>
                          <span className="shrink-0 rounded-full border border-[var(--fs-success-border)] px-3 py-1.5 text-[12px] font-bold">
                            تحديث
                          </span>
                        </>
                      ) : (
                        <>
                          <Upload className="h-6 w-6" strokeWidth={2.2} aria-hidden="true" />
                          <span className="break-all text-center">
                            {latest
                              ? pendingLocked
                                ? "المستند قيد المراجعة — استنى النتيجة"
                                : latest.status === "rejected"
                                  ? "ارفع مستند جديد بعد الرفض"
                                  : latest.status === "expired"
                                    ? "المستند منتهي — ارفع واحد جديد"
                                    : "دوس لاختيار ملف جديد"
                              : "صوّر المستند أو اختار صورة أو ملف PDF"}
                          </span>
                          <span className="text-[12px] font-semibold text-[var(--fs-text-muted)]">
                            صورة واضحة من غير انعكاس إضاءة · لحد ١٠ ميجا · بتتشاف
                            من الإدارة بس
                          </span>
                        </>
                      )}
                    </label>

                    {isUploading ? (
                      <p
                        role="status"
                        className="font-bold text-[var(--fs-brand-text)]"
                      >
                        {uploadStage === "compressing"
                          ? "بنضغط الصورة…"
                          : uploadStage === "uploading"
                            ? "بنرفع المستند…"
                            : "بنسجّل المستند…"}
                      </p>
                    ) : null}

                    {latest?.status === "rejected" ? (
                      <div className="rounded-2xl bg-[var(--fs-danger-alert-bg)] p-3 text-sm leading-6 text-[var(--fs-danger)]">
                        <p className="font-bold">
                          {latest.rejection_reason
                            ? `سبب الرفض: ${latest.rejection_reason}`
                            : "المستند ده اترفض."}
                        </p>
                        <p className="mt-1">
                          ارفع صورة أوضح أو ملف PDF من جديد وهنراجعه تاني.
                        </p>
                      </div>
                    ) : latest?.status === "pending" ? (
                      <p className="text-[12px] text-[var(--fs-text-muted)]">
                        المستند وصلنا وهو قيد المراجعة.
                      </p>
                    ) : null}
                  </div>
                );
              })}

              <p className="px-1 text-[12px] leading-5 text-[var(--fs-text-muted)]">
                بإرسال مستند جديد، المستند بيروح للمراجعة؛ ولو حسابك لسه مش
                موثّق، حالته بتتحول «قيد المراجعة» لحد ما الأدمن يخلص
                المراجعة، ولو موثّق بيضل موثّق.
              </p>
            </section>

            {driverStatus === "verified" && !isPreview && subscriptionActive === true ? (
              <section aria-labelledby="driver-subscription-heading" className="fs-card rounded-[20px] p-5">
                <div className="flex items-center gap-3">
                  <span className="fs-icon-tile">
                    <Wallet className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <h2 id="driver-subscription-heading" className="block text-[16px] font-bold text-[var(--fs-text)]">
                      اشتراكك الشهري شغال
                    </h2>
                    <span className="mt-0.5 block text-sm leading-6 text-[var(--fs-text-muted)]">
                      ٢٠٠ جنيه للشهر الميلادي بس — انشر رحلات بعربيتك واكسب كاش، ١٠٠٪ ليك من غير أي نسبة.
                    </span>
                  </span>
                </div>
                <Link
                  href="/driver/subscription"
                  className={`tap mt-4 flex h-[52px] items-center justify-center rounded-2xl px-4 font-bold transition active:scale-[0.985] ${
                    subscriptionActive === true
                      ? "bg-[var(--fs-surface-2)] text-[var(--fs-text)]"
                      : "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                  }`}
                >
                  إدارة الاشتراك
                </Link>
              </section>
            ) : null}
          </>
        )}
      </div>
      <ConfirmSheet
        open={pendingReplaceType !== null}
        title="تحديث مستند مقبول؟"
        description="المستند ده مقبول بالفعل. لو رفعت واحد جديد هيروح للمراجعة من الأول. متأكد إنك عايز تحدّثه؟"
        confirmLabel="أيوه، حدّث المستند"
        cancelLabel="لأ، خليه زي ما هو"
        onCancel={() => setPendingReplaceType(null)}
        onConfirm={() => {
          const type = pendingReplaceType;
          setPendingReplaceType(null);
          if (!type) return;
          // Re-check at confirm time: status may have changed while
          // the sheet was open. Only an approved, idle document may
          // proceed to the picker — the same upload path as before.
          const latest = submissions.find(
            (submission) => submission.submission_type === type,
          );
          if (
            latest?.status !== "approved" ||
            uploadingType !== null ||
            savingVehicle
          ) {
            return;
          }
          // Synchronous click inside the confirm handler keeps the
          // user activation file pickers require (Safari/iOS). The
          // one-shot pass lets this click past the input guard.
          confirmedReplaceRef.current = type;
          document.getElementById(`driver-doc-${type}`)?.click();
          // If the picker did not consume the pass (click refused),
          // do not leave a stale pass armed for a later activation.
          if (confirmedReplaceRef.current === type) {
            confirmedReplaceRef.current = null;
          }
        }}
      />
    </main>
  );
}
