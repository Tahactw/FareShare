"use client";

import Link from "next/link";


import {
  useCallback,
  useEffect,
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
import { deleteVerificationFile, uploadVerificationFile } from "@/lib/upload";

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
  | "is_default"
>;

type SubmissionRow = Pick<
  VerificationSubmission,
  "id" | "user_id" | "submission_type" | "s3_object_key" | "status"
> & {
  created_at?: string | null;
};

type PayoutProfile = Pick<
  UserProfile,
  "instapay_handle" | "wallet_phone" | "driver_status"
>;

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

const MOCK_VEHICLES: VehicleRow[] = [
  {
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
    is_default: true,
  },
  {
    id: "preview-vehicle-2",
    driver_id: PREVIEW_USER_ID,
    make: "Kia",
    model: "Cerato",
    model_year: 2020,
    color: "أبيض",
    plate_number: "س ص ع ٤٥٦",
    max_passenger_seats: 4,
    has_ac: true,
    verification_status: "pending",
    is_default: false,
  },
];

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
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionRow[]>([]);
  const [form, setForm] = useState<VehicleForm>(createEmptyVehicleForm);
  const [showVehicleForm, setShowVehicleForm] = useState(false);
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [defaultBusyId, setDefaultBusyId] = useState<string | null>(null);
  const [instapayHandle, setInstapayHandle] = useState("");
  const [walletPhone, setWalletPhone] = useState("");
  const [driverStatus, setDriverStatus] = useState("");
  const [savingPayout, setSavingPayout] = useState(false);
  const [uploadingType, setUploadingType] = useState<DocumentType | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const userId = identity.userId ?? (isPreview ? PREVIEW_USER_ID : null);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError(null);

    // Session-strict: the live session is the only source of truth. A stale
    // stored id must never resurrect a signed-out user; an expired session
    // must reach «محتاجين تسجيل الدخول». A signed-in user with cleared
    // localStorage still resolves via the live session (Round 17 case).
    const sessionUser = await getSessionUser();
    const liveUserId = sessionUser?.id ?? null;
    const campusId = window.localStorage.getItem("fareshare_campus_id");
    setIdentity({ userId: liveUserId, campusId });

    const db = getDb();

    if (!db) {
      setIsPreview(true);
      setVehicles(MOCK_VEHICLES);
      setSubmissions(MOCK_SUBMISSIONS);
      setInstapayHandle("@fareshare.driver");
      setWalletPhone("01000000000");
      setDriverStatus("pending_review");
      setLoading(false);
      return;
    }

    setIsPreview(false);

    if (!liveUserId) {
      setVehicles([]);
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
            .order("is_default", { ascending: false })
            .order("created_at", { ascending: false }),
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
            .select("instapay_handle,wallet_phone,driver_status")
            .eq("user_id", liveUserId)
            .maybeSingle(),
        ]);

      if (vehiclesResult.error) throw vehiclesResult.error;
      if (submissionsResult.error) throw submissionsResult.error;
      if (profileResult.error) throw profileResult.error;

      setVehicles(
        (vehiclesResult.data ?? []) as unknown as VehicleRow[],
      );
      setSubmissions(
        (submissionsResult.data ?? []) as unknown as SubmissionRow[],
      );

      const profile = profileResult.data as unknown as PayoutProfile | null;
      setInstapayHandle(profile?.instapay_handle ?? "");
      setWalletPhone(profile?.wallet_phone ?? "");
      setDriverStatus(profile?.driver_status ?? "");
    } catch (caughtError) {
      console.error(caughtError);
      setError("مقدرناش نحمّل بيانات العربيات. جرّب تاني بعد شوية.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  async function handleAddVehicle(event: FormEvent<HTMLFormElement>) {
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

    const shouldBeDefault = vehicles.length === 0;
    const payload = {
      driver_id: userId,
      make: form.make.trim(),
      model: form.model.trim(),
      model_year: modelYear,
      color: form.color.trim(),
      plate_number: form.plateNumber.trim(),
      max_passenger_seats: seats,
      has_ac: form.hasAc,
      verification_status: "pending",
      is_default: shouldBeDefault,
    };

    try {
      let insertedVehicle: VehicleRow;

      if (isPreview) {
        insertedVehicle = {
          id: `preview-vehicle-${Date.now()}`,
          ...payload,
        } as VehicleRow;
      } else {
        const db = getDb();
        if (!db) throw new Error("Database unavailable");

        const result = await db
          .from("vehicles")
          .insert(payload)
          .select("*")
          .single();

        if (result.error) throw result.error;
        insertedVehicle = result.data as unknown as VehicleRow;
      }

      setVehicles((current) => [
        insertedVehicle,
        ...current.map((vehicle) =>
          shouldBeDefault ? { ...vehicle, is_default: false } : vehicle,
        ),
      ]);
      setForm(createEmptyVehicleForm());
      setShowVehicleForm(false);
      setFeedback("اتضافت العربية وهنراجع بياناتها. خليك قريب!");
    } catch (caughtError) {
      console.error(caughtError);
      setError("العربية مااتضافتش. اتأكد من البيانات وجرّب تاني.");
    } finally {
      setSavingVehicle(false);
    }
  }

  async function handleSetDefault(vehicleId: string) {
    if (!userId) return;

    setDefaultBusyId(vehicleId);
    setError(null);
    setFeedback(null);
    let defaultVerified = false;

    try {
      if (!isPreview) {
        const db = getDb();
        if (!db) throw new Error("Database unavailable");

        // Round 19: set the new default FIRST and verify the row actually
        // changed. The old order cleared every default first, so if the
        // second update then matched zero rows (deleted vehicle, RLS) or
        // failed, the driver was left with NO default vehicle while the
        // UI claimed success — a bare update returns no error on 0 rows.
        // With set-first, a failure leaves the old default intact.
        const defaultResult = await db
          .from("vehicles")
          .update({ is_default: true })
          .eq("id", vehicleId)
          .eq("driver_id", userId)
          .select("id");

        if (defaultResult.error) throw defaultResult.error;
        if (!defaultResult.data || defaultResult.data.length !== 1) {
          throw new Error("default vehicle did not change");
        }
        defaultVerified = true;

        const clearResult = await db
          .from("vehicles")
          .update({ is_default: false })
          .eq("driver_id", userId)
          .neq("id", vehicleId)
          .select("id");

        if (clearResult.error) throw clearResult.error;
      }

      setVehicles((current) =>
        current.map((vehicle) => ({
          ...vehicle,
          is_default: vehicle.id === vehicleId,
        })),
      );
      setFeedback("العربية دي بقت الافتراضية لمشاويرك.");
    } catch (caughtError) {
      console.error(caughtError);
      if (defaultVerified) {
        setError(
          "العربية الافتراضية اتغيرت، بس تنظيف الافتراضية القديمة ما كملش — حدّث الصفحة واتأكد.",
        );
      } else {
        setError("مقدرناش نغيّر العربية الافتراضية. جرّب تاني.");
      }
    } finally {
      setDefaultBusyId(null);
    }
  }

  async function handleSavePayout(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!userId) return;

    if (!instapayHandle.trim() && !walletPhone.trim()) {
      setError("اكتب InstaPay أو رقم المحفظة عشان نعرف نبعتلك الفلوس فين.");
      return;
    }

    setSavingPayout(true);
    setError(null);
    setFeedback(null);

    try {
      if (!isPreview) {
        const db = getDb();
        if (!db) throw new Error("Database unavailable");

        const result = await db
          .from("user_profiles")
          .update({
            instapay_handle: instapayHandle.trim() || null,
            wallet_phone: walletPhone.trim() || null,
          })
          .eq("user_id", userId)
          .select("user_id");

        if (result.error) throw result.error;
        if (!result.data || result.data.length !== 1) {
          throw new Error("payout profile row did not change");
        }
      }

      setFeedback("اتحفظت بيانات استلام الفلوس.");
    } catch (caughtError) {
      console.error(caughtError);
      setError("بيانات الاستلام مااتحفظتش. جرّب تاني.");
    } finally {
      setSavingPayout(false);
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
    const objectKey = `verifications/${userId}/${submissionType}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;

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
              "عندك مستند من نفس النوع قيد المراجعة بالفعل. استنّى نتيجة المراجعة — ولو اترفض هتقدر ترفع واحد جديد.",
            );
            return;
          }
          throw insertResult.error;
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
        savedSubmission = insertResult.data as unknown as SubmissionRow;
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
        setError("مقدرناش نسجّل المستند. جرّب تاني.");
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
            عربياتي وتوثيقي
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
              لو عندك عربية وعايز توصّل زمايلك وتكسب: ضيف عربيتك وارفع رخصتك
              ورخصة العربية وحساب الاستلام، وطلبك هيروح للمراجعة. بعد القبول
              هتتفتح لك لوحة السائق والرحلات والأرباح. رسوم خدمة المنصة ١٠٪
              بتتخصم من مستحقاتك إنت كسائق — الراكب بيدفع السعر المعروض بس
              من غير أي زيادة عليه.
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
              سجّل دخولك الأول عشان تقدر تضيف عربياتك وتتابع مستحقاتك من الركّاب.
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
                    عربياتي
                  </h2>
                  <p className="text-[#9BAEB3]">
                    {vehicles.length > 0
                      ? `${vehicles.length} عربية مسجّلة`
                      : "ضيف أول عربية ليك"}
                  </p>
                </div>
                <button
                  type="button"
                  className={secondaryButtonClassName}
                  onClick={() => setShowVehicleForm((visible) => !visible)}
                >
                  {showVehicleForm ? "قفل" : "+ عربية"}
                </button>
              </div>

              {showVehicleForm ? (
                <form
                  onSubmit={handleAddVehicle}
                  className="flex flex-col gap-4 rounded-b-2xl rounded-t-3xl border border-gray-100 bg-white p-4 shadow-sm"
                >
                  <div>
                    <h3 className="text-lg font-extrabold text-[#F2F6F7]">
                      عربية جديدة
                    </h3>
                    <p className="text-[#9BAEB3]">
                      اكتب البيانات زي ما هي في الرخصة.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="flex flex-col gap-2 font-bold">
                      الماركة
                      <input
                        className={inputClassName}
                        value={form.make}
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
                    {savingVehicle ? "بنضيف العربية..." : "ضيف العربية"}
                  </button>
                </form>
              ) : null}

              {vehicles.length === 0 ? (
                <div className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
                  <p className="font-extrabold text-[#F2F6F7]">
                    لسه مفيش عربيات
                  </p>
                  <p className="mt-2 text-[#9BAEB3]">
                    دوس على «+ عربية» وابدأ جهّز حسابك كسائق.
                  </p>
                </div>
              ) : (
                vehicles.map((vehicle) => (
                  <article
                    key={vehicle.id}
                    className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-extrabold text-[#F2F6F7]">
                            {vehicle.make} {vehicle.model}
                          </h3>
                          {vehicle.is_default ? (
                            <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-[#FFB03A]">
                              الافتراضية
                            </span>
                          ) : null}
                        </div>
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

                    {!vehicle.is_default ? (
                      <button
                        type="button"
                        className={`${secondaryButtonClassName} w-full`}
                        disabled={defaultBusyId !== null}
                        onClick={() => void handleSetDefault(vehicle.id)}
                      >
                        {defaultBusyId === vehicle.id
                          ? "بنحفظ..."
                          : "خلّيها الافتراضية"}
                      </button>
                    ) : null}
                  </article>
                ))
              )}
            </section>

            <form
              onSubmit={handleSavePayout}
              className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"
            >
              <div>
                <h2 className="text-xl font-extrabold text-[#F2F6F7]">
                  بيانات استلام الفلوس
                </h2>
                <p className="mt-2 text-[#9BAEB3]">
                  اكتب وسيلة واحدة على الأقل. الركّاب هيحوّلوا عليها مستحقاتك.
                </p>
              </div>

              <label className="flex flex-col gap-2 font-bold">
                حساب إنستا باي (InstaPay)
                <input
                  dir="ltr"
                  className={`${inputClassName} text-left`}
                  value={instapayHandle}
                  onChange={(event) => setInstapayHandle(event.target.value)}
                  placeholder="name@instapay"
                  autoComplete="off"
                />
              </label>

              <label className="flex flex-col gap-2 font-bold">
                رقم المحفظة
                <input
                  dir="ltr"
                  className={`${inputClassName} text-left`}
                  type="tel"
                  inputMode="tel"
                  value={walletPhone}
                  onChange={(event) => setWalletPhone(event.target.value)}
                  placeholder="01xxxxxxxxx"
                  autoComplete="tel"
                />
              </label>

              <button
                type="submit"
                className={`${primaryButtonClassName} w-full`}
                disabled={savingPayout}
              >
                {savingPayout ? "بنحفظ..." : "احفظ بيانات الاستلام"}
              </button>
            </form>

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
                      disabled={uploadingType !== null}
                      onChange={(event) =>
                        void handleDocumentSelected(document.type, event)
                      }
                      className="hidden"
                    />
                    <label
                      htmlFor={`driver-doc-${document.type}`}
                      className="tap flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-xl border border-dashed border-[#3B82F6] bg-white px-4 py-3 text-sm font-bold text-[#FFB03A] transition active:scale-[0.98] disabled:opacity-50"
                    >
                      <span className="break-all">
                        {latest
                          ? `تم الرفع — اختار ملف جديد للاستبدال`
                          : "اختار صورة أو ملف PDF"}
                      </span>
                    </label>

                    {isUploading ? (
                      <p className="font-bold text-[#FFB03A]">
                        بنسجّل المستند...
                      </p>
                    ) : null}

                    {latest ? (
                      <p
                        dir="ltr"
                        className="break-all text-left text-xs text-[#9BAEB3]"
                      >
                        {latest.s3_object_key}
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
          </>
        )}
      </div>
    </main>
  );
}
