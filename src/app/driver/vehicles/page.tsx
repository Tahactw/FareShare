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
  type UserProfile,
  type Vehicle,
  type VerificationSubmission,
} from "@/lib/backend";
import {
  deleteVerificationFile,
  uploadVerificationFile,
  verificationObjectKey,
} from "@/lib/upload";
import DriverSubscriptionCard from "@/components/DriverSubscriptionCard";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";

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
    description: "صوّر رخصة سارية وواضحة من قدام.",
  },
  {
    type: "vehicle_registration",
    title: "رخصة العربية",
    description: "صوّر رخصة العربية، وتأكد إن البيانات واضحة.",
  },
] as const;

type DocumentType = (typeof DOCUMENT_TYPES)[number]["type"];

const PREVIEW_USER_ID = "preview-driver";
const inputClassName =
  "min-h-[48px] w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[15px] text-[#F2F6F7] outline-none transition placeholder:text-gray-400 focus:border-[#FFB03A] focus:ring-2 focus:ring-blue-100";
const primaryButtonClassName =
  "flex min-h-[48px] items-center justify-center rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";
const secondaryButtonClassName =
  "flex min-h-[48px] items-center justify-center rounded-xl border border-[#3B82F6] px-4 py-3 font-bold text-[#FFB03A] transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50";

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

function PreviewNotice() {
  return (
    <aside className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-[#F2F6F7]">
      <p className="font-extrabold text-[#FFB03A]">وضع المعاينة</p>
      <p className="mt-2 text-[15px] leading-relaxed text-[#9BAEB3]">
        مفيش اتصال بقاعدة البيانات دلوقتي، فبنعرض بيانات تجريبية. أي تعديل
        هنا مش هيتحفظ.
      </p>
    </aside>
  );
}

function VehicleStatusBadge({ status }: { status: string }) {
  const config =
    status === "verified"
      ? { label: "موثّقة", className: "bg-green-50 text-[#16A34A]" }
      : status === "rejected"
        ? { label: "مرفوضة", className: "bg-red-50 text-[#F87171]" }
        : status === "inactive"
          ? { label: "غير نشطة", className: "bg-gray-100 text-[#9BAEB3]" }
          : {
              label: "قيد المراجعة",
              className: "bg-amber-50 text-[#D97706]",
            };

  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${config.className}`}
    >
      {config.label}
    </span>
  );
}

function SubmissionStatusBadge({ status }: { status: string }) {
  const config =
    status === "approved"
      ? { label: "مقبول", className: "bg-green-50 text-[#16A34A]" }
      : status === "rejected"
        ? { label: "مرفوض", className: "bg-red-50 text-[#F87171]" }
        : status === "expired"
          ? { label: "منتهي", className: "bg-gray-100 text-[#9BAEB3]" }
          : {
              label: "قيد المراجعة",
              className: "bg-amber-50 text-[#D97706]",
            };

  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${config.className}`}
    >
      {config.label}
    </span>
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
  const [uploadingType, setUploadingType] = useState<DocumentType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vehicleLoadFailed, setVehicleLoadFailed] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const userId = identity.userId ?? (isPreview ? PREVIEW_USER_ID : null);
  // Sequence guard: a load started for the previous account must not
  // commit after a cross-tab identity change cleared the page.
  const loadSeqRef = useRef(0);

  const loadPage = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const stale = () => seq !== loadSeqRef.current;
    setLoading(true);
    setError(null);
    setVehicleLoadFailed(false);

    // Session-strict: the live session is the only source of truth. A stale
    // stored id must never resurrect a signed-out user; an expired session
    // must reach «محتاجين تسجيل الدخول». A signed-in user with cleared
    // localStorage still resolves via the live session (Round 17 case).
    const sessionUser = await getSessionUser();
    if (stale()) return;
    const liveUserId = sessionUser?.id ?? null;
    const campusId = window.localStorage.getItem("fareshare_campus_id");
    setIdentity({ userId: liveUserId, campusId });

    const db = getDb();

    if (!db) {
      setIsPreview(true);
      setVehicle(MOCK_VEHICLE);
      setSubmissions(MOCK_SUBMISSIONS);
      setDriverStatus("pending_review");
      setLoading(false);
      return;
    }

    setIsPreview(false);

    if (!liveUserId) {
      setVehicle(null);
      setSubmissions([]);
      setLoading(false);
      return;
    }

    try {
      const [vehiclesResult, submissionsResult, profileResult] =
        await Promise.all([
          db
            .from("vehicles")
            .select("*")
            .eq("driver_id", liveUserId)
            .order("created_at", { ascending: false })
            .limit(1),
          db
            .from("verification_submissions")
            .select("*")
            .eq("user_id", liveUserId)
            .in("submission_type", [
              "driver_license",
              "vehicle_registration",
            ])
            .order("created_at", { ascending: false }),
          db
            .from("user_profiles")
            .select("driver_status")
            .eq("user_id", liveUserId)
            .maybeSingle(),
        ]);

      if (stale()) return;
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
          "driver_status"
        > | null;
        setDriverStatus(profile?.driver_status ?? "");
      }
      if (submissionsResult.error || profileResult.error) {
        setError("جزء من بياناتك ما اتحمّلش. جرّب تحديث الصفحة.");
      }
    } catch (caughtError) {
      if (stale()) return;
      console.error(caughtError);
      setVehicleLoadFailed(true);
      setError("مقدرناش نحمّل بيانات العربية. جرّب تاني بعد شوية.");
    } finally {
      if (!stale()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  // Cross-tab sign-out / account switch: clear the previous driver's
  // vehicle/submissions/form immediately, then reload as the live user.
  useAuthIdentityInvalidation(() => {
    loadSeqRef.current += 1;
    setIdentity({ userId: null, campusId: null });
    setVehicle(null);
    setSubmissions([]);
    setDriverStatus("");
    setForm(createEmptyVehicleForm());
    setShowVehicleForm(false);
    setError(null);
    setFeedback(null);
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
    if (!userId) return;

    const modelYear = Number(form.modelYear);
    const seats = Number(form.seats);
    const maximumYear = new Date().getFullYear() + 1;

    if (
      !form.make.trim() ||
      !form.model.trim() ||
      !form.color.trim() ||
      !form.plateNumber.trim()
    ) {
      setError("كمّل كل بيانات العربية الأول.");
      return;
    }

    if (
      !Number.isInteger(modelYear) ||
      modelYear < 1980 ||
      modelYear > maximumYear
    ) {
      setError("اكتب موديل سنة صحيح.");
      return;
    }

    if (!Number.isInteger(seats) || seats < 1 || seats > 6) {
      setError("عدد الأماكن لازم يكون من ١ لـ ٦.");
      return;
    }

    setSavingVehicle(true);
    setError(null);
    setFeedback(null);

    const payload = {
      make: form.make.trim(),
      model: form.model.trim(),
      model_year: modelYear,
      color: form.color.trim(),
      plate_number: form.plateNumber.trim(),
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
              setError(message);
              return;
            }
            throw result.error;
          }
          savedVehicle = result.data as unknown as VehicleRow;
        }
      }

      setVehicle(savedVehicle);
      setForm(createEmptyVehicleForm());
      setShowVehicleForm(false);
      setFeedback(
        !vehicle
          ? "اتضافت عربيتك وهنراجع بياناتها. خليك قريب!"
          : identityChanged && wasVerified
            ? "اتحفظت التعديلات. عشان غيّرت بيانات العربية الأساسية، رجعت قيد المراجعة — ارفع رخصة العربية من جديد تحت عشان تتأكد."
            : "اتحفظت بيانات عربيتك.",
      );
    } catch (caughtError) {
      console.error(caughtError);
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
      } else {
        setError("بيانات العربية مااتحفظتش. اتأكد من البيانات وجرّب تاني.");
      }
    } finally {
      setSavingVehicle(false);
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
    if (!file || !userId) return;

    // Round 13: same 10MB guard as the student-ID upload (was unchecked here).
    if (file.size > 10 * 1024 * 1024) {
      setError("الملف كبير. اختار ملف أقل من ١٠ ميجا.");
      input.value = "";
      return;
    }

    setUploadingType(submissionType);
    setError(null);
    setFeedback(null);

    // Random suffix: two concurrent same-millisecond uploads must never
    // share a key, or an orphan cleanup could delete the other's live file.
    const objectKey = verificationObjectKey(userId, submissionType, file);

    let stage: "upload" | "insert" | "profile" = "upload";

    try {
      const payload = {
        user_id: userId,
        submission_type: submissionType,
        s3_object_key: objectKey,
        extracted_metadata: {
          original_file_name: file.name,
          mime_type: file.type,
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
          setError(
            "عندك مستند من نفس النوع قيد المراجعة بالفعل. استنّى نتيجة المراجعة — ولو اترفض هتقدر ترفع واحد جديد.",
          );
          return;
        }

        await uploadVerificationFile(file, objectKey);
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
            void deleteVerificationFile(objectKey);
            setError(
              await classifySubmissionInsertConflict(userId, submissionType),
            );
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

      setSubmissions((current) => [savedSubmission, ...current]);
      setDriverStatus(storedDriverStatus);
      setFeedback(
        storedDriverStatus === "verified"
          ? "اترفع المستند واتسجّل للمراجعة، وحسابك لسه موثّق — مش محتاج تستنى."
          : "اترفع المستند واتسجّل للمراجعة. هنبلغك أول ما الإدارة تراجعه.",
      );
    } catch (caughtError) {
      console.error(caughtError);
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
      setUploadingType(null);
      input.value = "";
    }
  }

  return (
    <main
      dir="rtl"
      lang="ar"
      className="min-h-screen bg-[#12181A] text-[15px] leading-relaxed text-[#F2F6F7]"
      data-campus-id={identity.campusId ?? ""}
    >
      <div className="mx-auto flex max-w-[430px] flex-col gap-4 px-4 pb-10 pt-6">
        <header>
          <p className="font-bold text-[#FFB03A]">فير شير للسائقين</p>
          <h1 className="mt-2 text-2xl font-extrabold text-[#F2F6F7]">
            عربيتي وتوثيقي
          </h1>
          <p className="mt-2 text-[#9BAEB3]">
            ظبّط عربيتك وبياناتك عشان تستقبل مشاوير وفلوسك من غير دوشة.
          </p>
        </header>

        {isPreview ? <PreviewNotice /> : null}

        {driverStatus === "none" ? (
          <div className="rounded-2xl border border-sky-100 bg-sky-50 p-4 text-sm leading-7 text-[#1E3A5F]">
            <p className="font-bold">دي صفحة التقديم كسائق — مش إدارة سائقين بس</p>
            <p className="mt-1">
              لو عندك عربية وعايز توصّل زمايلك وتكسب: ضيف عربيتك وارفع رخصة
              القيادة ورخصة العربية، وطلبك هيروح لمراجعة الإدارة شخصيًا.
              بعد الموافقة هتدفع اشتراك ٢٠٠ جنيه إنستاباي كل شهر وترفع
              صورة التحويل، وأول ما يتأكد الاستلام حسابك هيتفعّل وتنزّل
              رحلات وقت ما تكون طالع من الجامعة. والفلوس كلها ليك:
              بتاخد أجرتك كاش من الركاب لما توصلهم، وإحنا ما بناخدش
              نسبة من رحلاتك — الاشتراك الشهري هو كل اللي بتدفعه.
            </p>
          </div>
        ) : null}

        {error ? (
          <div className="rounded-2xl border border-red-100 bg-red-50 p-4 font-bold text-[#F87171]">
            {error}
          </div>
        ) : null}

        {feedback ? (
          <div className="rounded-2xl border border-green-100 bg-green-50 p-4 font-bold text-[#16A34A]">
            {feedback}
          </div>
        ) : null}

        {loading ? (
          <div className="flex min-h-40 items-center justify-center rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <div className="flex flex-col items-center gap-4 text-[#9BAEB3]">
              <span className="h-8 w-8 animate-spin rounded-full border-4 border-blue-100 border-t-[#3B82F6]" />
              <span>بنحمّل بياناتك...</span>
            </div>
          </div>
        ) : !userId ? (
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <h2 className="text-lg font-extrabold text-[#F2F6F7]">
              محتاجين تسجيل الدخول
            </h2>
            <p className="mt-2 text-[#9BAEB3]">
              سجّل دخولك الأول عشان تقدر تضيف عربيتك وتتابع مستحقاتك من الركّاب.
            </p>
            <Link
              href="/auth?mode=signin&redirect=/driver/vehicles"
              className="mt-4 block min-h-[48px] rounded-xl bg-[#FF9605] px-4 py-3 font-bold text-[#171717] transition active:scale-[0.98]"
            >
              تسجيل الدخول
            </Link>
          </section>
        ) : (
          <>
            <section className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="text-xl font-extrabold text-[#F2F6F7]">
                    عربيتي
                  </h2>
                  <p className="text-[#9BAEB3]">
                    {vehicle
                      ? "دي العربية اللي بتشتغل بيها في مشاويرك"
                      : "ضيف عربيتك عشان تبدأ"}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={vehicleLoadFailed && !vehicle}
                  className={secondaryButtonClassName}
                  onClick={() =>
                    showVehicleForm
                      ? setShowVehicleForm(false)
                      : openVehicleForm()
                  }
                >
                  {showVehicleForm
                    ? "قفل"
                    : vehicle
                      ? "عدّل بيانات العربية"
                      : "+ ضيف عربيتك"}
                </button>
              </div>

              {showVehicleForm ? (
                <form
                  onSubmit={handleSaveVehicle}
                  className="flex flex-col gap-4 rounded-b-2xl rounded-t-3xl border border-gray-100 bg-white p-4 shadow-sm"
                >
                  <div>
                    <h3 className="text-lg font-extrabold text-[#F2F6F7]">
                      {vehicle ? "عدّل بيانات عربيتك" : "بيانات عربيتك"}
                    </h3>
                    <p className="text-[#9BAEB3]">
                      اكتب البيانات زي ما هي في الرخصة.
                      {vehicle?.verification_status === "verified"
                        ? " لو غيّرت الماركة أو الموديل أو اللوحة، أو زوّدت عدد الأماكن، العربية هترجع قيد المراجعة."
                        : ""}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-2 font-bold">
                      الماركة
                      <input
                        className={inputClassName}
                        value={form.make}
                        maxLength={60}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            make: event.target.value,
                          }))
                        }
                        placeholder="Hyundai"
                        autoComplete="off"
                      />
                    </label>
                    <label className="flex flex-col gap-2 font-bold">
                      الموديل
                      <input
                        className={inputClassName}
                        value={form.model}
                        maxLength={60}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            model: event.target.value,
                          }))
                        }
                        placeholder="Elantra"
                        autoComplete="off"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-2 font-bold">
                      سنة الصنع
                      <input
                        className={inputClassName}
                        type="number"
                        inputMode="numeric"
                        min={1980}
                        max={new Date().getFullYear() + 1}
                        value={form.modelYear}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            modelYear: event.target.value,
                          }))
                        }
                      />
                    </label>
                    <label className="flex flex-col gap-2 font-bold">
                      اللون
                      <input
                        className={inputClassName}
                        value={form.color}
                        maxLength={60}
                        onChange={(event) =>
                          setForm((current) => ({
                            ...current,
                            color: event.target.value,
                          }))
                        }
                        placeholder="فضي"
                      />
                    </label>
                  </div>

                  <label className="flex flex-col gap-2 font-bold">
                    رقم اللوحة
                    <input
                      className={inputClassName}
                      value={form.plateNumber}
                        maxLength={30}
                      onChange={(event) =>
                        setForm((current) => ({
                          ...current,
                          plateNumber: event.target.value,
                        }))
                      }
                      placeholder="أ ب ج ١٢٣"
                    />
                  </label>

                  <label className="flex flex-col gap-2 font-bold">
                    أماكن الركاب المتاحة
                    <select
                      className={inputClassName}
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
                          {seats} {seats === 1 ? "مكان" : "أماكن"}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex min-h-[48px] items-center justify-between gap-4 rounded-xl bg-[#232F33] px-4 py-3 font-bold">
                    <span>العربية فيها تكييف</span>
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-[#3B82F6]"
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
                    disabled={savingVehicle}
                  >
                    {savingVehicle ? "بنحفظ..." : vehicle ? "احفظ التعديلات" : "ضيف العربية"}
                  </button>
                </form>
              ) : null}

              {!vehicle ? (
                <div className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
                  <p className="font-extrabold text-[#F2F6F7]">
                    لسه مضفتش عربيتك
                  </p>
                  <p className="mt-2 text-[#9BAEB3]">
                    دوس على «+ ضيف عربيتك» وابدأ جهّز حسابك كسائق.
                  </p>
                </div>
              ) : (
                <article className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-lg font-extrabold text-[#F2F6F7]">
                        {vehicle.make} {vehicle.model}
                      </h3>
                      <p className="mt-2 text-[#9BAEB3]">
                        موديل {vehicle.model_year} · {vehicle.color}
                      </p>
                    </div>
                    <VehicleStatusBadge
                      status={String(vehicle.verification_status)}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#232F33] p-4">
                    <div>
                      <p className="text-xs text-[#9BAEB3]">اللوحة</p>
                      <p className="font-bold">{vehicle.plate_number}</p>
                    </div>
                    <div>
                      <p className="text-xs text-[#9BAEB3]">الأماكن</p>
                      <p className="font-bold">
                        {vehicle.max_passenger_seats} ركاب كحد أقصى
                      </p>
                    </div>
                    <p className="col-span-2 text-[#9BAEB3]">
                      {vehicle.has_ac ? "تكييف متاح" : "من غير تكييف"}
                    </p>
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
                <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF7ED] p-4 text-[#D97706]">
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

            <section className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="text-xl font-extrabold text-[#F2F6F7]">
                    توثيق السائق
                  </h2>
                  <p className="mt-2 text-[#9BAEB3]">
                    صوّر المستندين بكاميرا الموبايل عشان نراجع حسابك.
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-violet-50 px-3 py-1 text-xs font-bold text-[#8B5CF6]">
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
                    className="flex flex-col gap-4 rounded-xl border border-gray-100 bg-[#232F33] p-4"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h3 className="font-extrabold text-[#F2F6F7]">
                          {document.title}
                        </h3>
                        <p className="mt-2 text-sm text-[#9BAEB3]">
                          {document.description}
                        </p>
                      </div>
                      {latest ? (
                        <SubmissionStatusBadge
                          status={String(latest.status)}
                        />
                      ) : null}
                    </div>

                    {/* Round 13: native file input renders its button in the
                        browser's UI language; hide it and use an Arabic
                        label button instead (same pattern as /profile). */}
                    <input
                      id={`driver-doc-${document.type}`}
                      type="file"
                      accept="image/*,.pdf"
                      capture="environment"
                      disabled={uploadingType !== null || pendingLocked}
                      onChange={(event) =>
                        void handleDocumentSelected(document.type, event)
                      }
                      className="hidden"
                    />
                    <label
                      htmlFor={`driver-doc-${document.type}`}
                      className={`tap flex min-h-[48px] w-full ${
                        pendingLocked
                          ? "pointer-events-none cursor-not-allowed opacity-50"
                          : "cursor-pointer"
                      } items-center justify-center rounded-xl border border-dashed border-[#3B82F6] bg-white px-4 py-3 text-sm font-bold text-[#FFB03A] transition active:scale-[0.98]`}
                    >
                      <span className="break-all">
                        {latest
                          ? pendingLocked
                            ? "قيد المراجعة"
                            : `تم الرفع — اختار ملف جديد للاستبدال`
                          : "اختار صورة أو ملف PDF"}
                      </span>
                    </label>

                    {isUploading ? (
                      <p className="font-bold text-[#FFB03A]">
                        بنسجّل المستند...
                      </p>
                    ) : null}

                    {latest?.status === "rejected" ? (
                      <div className="rounded-xl bg-red-50 p-3 text-sm text-[#F87171]">
                        <p className="font-bold">
                          {latest.rejection_reason
                            ? `سبب الرفض: ${latest.rejection_reason}`
                            : "المستند ده اترفض."}
                        </p>
                        <p className="mt-1">
                          ارفع صورة أوضح من جديد وهنراجعها تاني.
                        </p>
                      </div>
                    ) : latest ? (
                      <p className="text-xs text-[#9BAEB3]">
                        {latest.status === "approved"
                          ? "المستند ده اتقبل خلاص."
                          : "المستند وصلنا وهو قيد المراجعة."}
                      </p>
                    ) : null}
                  </div>
                );
              })}

              <p className="text-sm text-[#9BAEB3]">
                بإرسال مستند جديد، المستند بيروح للمراجعة؛ ولو حسابك لسه مش
                موثّق، حالته بترجع «قيد المراجعة» لحد ما الأدمن يخلص
                المراجعة.
              </p>
            </section>

            {driverStatus === "verified" && !isPreview ? (
              <DriverSubscriptionCard userId={userId} />
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
