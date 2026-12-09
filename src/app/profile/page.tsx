"use client";

import { User } from "lucide-react";


import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { uploadVerificationFile } from "@/lib/upload";
import { getAuth, getDb } from "@/lib/backend";

type ProfileRow = {
  id: string;
  name?: string | null;
  full_name?: string | null;
  faculty?: string | null;
  email?: string | null;
  university_email?: string | null;
  phone?: string | null;
  phone_e164?: string | null;
  rating?: number | null;
  rating_avg?: number | null;
  rating_count?: number | null;
  student_status?: string | null;
  driver_status?: string | null;
  role_flags?: string[] | null;
};

type SubmissionRow = {
  id: string;
  status: string;
  rejection_reason?: string | null;
  expires_at?: string | null;
  created_at?: string | null;
};

type StatusMeta = {
  label: string;
  className: string;
};

const chipBase =
  "inline-flex items-center rounded-full px-3 py-1 text-xs font-bold";

function studentStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    case "verified":
      return {
        label: "طالب موثّق",
        className: `${chipBase} bg-green-50 text-[#16A34A]`,
      };
    case "pending_review":
      return {
        label: "التوثيق قيد المراجعة",
        className: `${chipBase} bg-amber-50 text-[#D97706]`,
      };
    case "rejected":
      return {
        label: "التوثيق مرفوض",
        className: `${chipBase} bg-red-50 text-[#DC2626]`,
      };
    case "expired":
      return {
        label: "التوثيق منتهي",
        className: `${chipBase} bg-red-50 text-[#DC2626]`,
      };
    default:
      return {
        label: "طالب غير موثّق",
        className: `${chipBase} bg-gray-100 text-[#6B7280]`,
      };
  }
}

function driverStatusMeta(status?: string | null): StatusMeta {
  switch (status) {
    case "verified":
    case "approved":
      return {
        label: "سوّاق موثّق",
        className: `${chipBase} bg-green-50 text-[#16A34A]`,
      };
    case "pending_review":
    case "pending":
      return {
        label: "بيانات السوّاق قيد المراجعة",
        className: `${chipBase} bg-amber-50 text-[#D97706]`,
      };
    case "rejected":
      return {
        label: "توثيق السوّاق مرفوض",
        className: `${chipBase} bg-red-50 text-[#DC2626]`,
      };
    case "inactive":
      return {
        label: "حساب السوّاق غير نشط",
        className: `${chipBase} bg-gray-100 text-[#6B7280]`,
      };
    default:
      return {
        label: "مش مسجّل كسوّاق",
        className: `${chipBase} bg-blue-50 text-[#3B82F6]`,
      };
  }
}

function submissionStatusMeta(status: string): StatusMeta {
  switch (status) {
    case "approved":
      return {
        label: "مقبول",
        className: `${chipBase} bg-green-50 text-[#16A34A]`,
      };
    case "rejected":
      return {
        label: "مرفوض",
        className: `${chipBase} bg-red-50 text-[#DC2626]`,
      };
    case "expired":
      return {
        label: "منتهي",
        className: `${chipBase} bg-red-50 text-[#DC2626]`,
      };
    default:
      return {
        label: "قيد المراجعة",
        className: `${chipBase} bg-amber-50 text-[#D97706]`,
      };
  }
}

const previewProfile: ProfileRow = {
  id: "preview-user",
  full_name: "سارة أحمد",
  faculty: "كلية الهندسة",
  email: "sara@example.edu.eg",
  phone: "01000000000",
  rating: 4.8,
  rating_count: 12,
  student_status: "unverified",
  driver_status: "not_driver",
  role_flags: [],
};

export default function ProfilePage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [preview, setPreview] = useState(false);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [latestSubmission, setLatestSubmission] =
    useState<SubmissionRow | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
  const [generatedObjectKey, setGeneratedObjectKey] = useState<string | null>(
    null,
  );

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      const db = getDb();
      const storedUserId = window.localStorage.getItem("fareshare_user_id");

      if (!db) {
        if (!active) return;
        const previewUserId = storedUserId ?? "preview-user";
        setPreview(true);
        setUserId(previewUserId);
        setProfile({ ...previewProfile, id: previewUserId });
        setLoading(false);
        return;
      }

      if (!storedUserId) {
        if (!active) return;
        setNeedsAuth(true);
        setLoading(false);
        return;
      }

      setUserId(storedUserId);

      try {
        const storedEmail = window.localStorage.getItem("fareshare_user_email");
        if (storedEmail) {
          setSessionEmail(storedEmail);
        } else {
          const sessionResult = (await getAuth()?.getSession()) as {
            data?: { user?: { email?: string } | null } | null;
          } | null;
          const emailFromSession = sessionResult?.data?.user?.email ?? null;
          if (emailFromSession && active) setSessionEmail(emailFromSession);
        }
      } catch {
        // Email display falls back to the profile row.
      }

      try {
        const { data, error } = await db
          .from("user_profiles")
          .select("*")
          .eq("user_id", storedUserId)
          .maybeSingle();

        if (error) throw error;
        if (!active) return;

        if (!data) {
          setLoadError("مش لاقيين بروفايل للحساب ده. جرّب تسجّل دخول من الأول.");
          return;
        }

        setProfile(data as unknown as ProfileRow);

        const submissionResponse = await db
          .from("verification_submissions")
          .select("id,status,rejection_reason,expires_at,created_at")
          .eq("user_id", storedUserId)
          .eq("submission_type", "student_id")
          .order("created_at", { ascending: false })
          .limit(1);

        if (!active) return;

        if (!submissionResponse.error && submissionResponse.data?.length) {
          const rows = submissionResponse.data as unknown as SubmissionRow[];
          setLatestSubmission(rows[0] ?? null);
        }
      } catch {
        if (active) {
          setLoadError("حصلت مشكلة وإحنا بنحمّل البروفايل. جرّب تاني.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadProfile();

    return () => {
      active = false;
    };
  }, []);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setUploadError(null);
    setUploadSuccess(null);

    if (file && file.size > 10 * 1024 * 1024) {
      setSelectedFile(null);
      event.target.value = "";
      setUploadError("الصورة كبيرة. اختار صورة أقل من ١٠ ميجا.");
      return;
    }

    setSelectedFile(file);
  }

  async function handleStudentVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!selectedFile || !userId || !profile) {
      setUploadError("صوّر أو اختار صورة بطاقة الجامعة الأول.");
      return;
    }

    setUploading(true);
    setUploadError(null);
    setUploadSuccess(null);

    const objectKey = `verifications/${userId}/student_id-${Date.now()}.jpg`;

    try {
      const db = getDb();

      if (db) {
        await uploadVerificationFile(selectedFile, objectKey);
        const { error: submissionError } = await db
          .from("verification_submissions")
          .insert({
            user_id: userId,
            submission_type: "student_id",
            s3_object_key: objectKey,
            extracted_metadata: {
              original_file_name: selectedFile.name,
              mime_type: selectedFile.type || "image/jpeg",
              size_bytes: selectedFile.size,
            },
            status: "pending",
          });

        if (submissionError) throw submissionError;

        const { error: profileError } = await db
          .from("user_profiles")
          .update({ student_status: "pending_review" })
          .eq("user_id", userId);

        if (profileError) throw profileError;
      }

      const now = new Date().toISOString();

      setProfile((current) =>
        current ? { ...current, student_status: "pending_review" } : current,
      );
      setLatestSubmission({
        id: db ? "submitted" : "preview-submission",
        status: "pending",
        created_at: now,
      });
      setGeneratedObjectKey(objectKey);
      setSelectedFile(null);

      if (fileInputRef.current) fileInputRef.current.value = "";

      setUploadSuccess(
        db
          ? "طلب التوثيق اتسجل وهنراجعه. هتلاقي الحالة هنا أول ما تتغيّر."
          : "الفلو اتجرب بنجاح في وضع المعاينة؛ مفيش ملف اترفع أو طلب حقيقي اتسجل.",
      );
    } catch {
      setUploadError(
        "معرفناش نسجّل طلب التوثيق دلوقتي. الصورة نفسها مش اترفعت؛ جرّب تاني.",
      );
    } finally {
      setUploading(false);
    }
  }

  function logout() {
    window.localStorage.removeItem("fareshare_user_id");
    window.localStorage.removeItem("fareshare_campus_id");
    router.push("/auth");
  }

  if (loading) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#F6F7F9] text-[15px] leading-relaxed text-[#111827]"
      >
        <div className="mx-auto max-w-[430px] px-4 py-6">
          <h1 className="mb-4 text-2xl font-extrabold">بروفايلك</h1>
          <div className="animate-pulse space-y-4">
            <div className="h-40 rounded-2xl bg-white" />
            <div className="h-56 rounded-2xl bg-white" />
          </div>
        </div>
      </main>
    );
  }

  if (needsAuth) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#F6F7F9] text-[15px] leading-relaxed text-[#111827]"
      >
        <div className="mx-auto max-w-[430px] px-4 py-6">
          <section className="rounded-2xl border border-gray-100 bg-white p-4 text-center shadow-sm">
            <User className="mx-auto mb-4 h-12 w-12 text-slate-300" strokeWidth={1.5} />
            <h1 className="mb-2 text-xl font-extrabold">سجّل دخول الأول</h1>
            <p className="mb-4 text-[#6B7280]">
              محتاجين نعرف حسابك عشان نعرض بياناتك وتوثيقك.
            </p>
            <Link
              href="/auth?mode=signin&redirect=/profile"
              className="block min-h-[48px] rounded-xl bg-[#3B82F6] px-4 py-3 font-bold text-white transition active:scale-[0.98]"
            >
              تسجيل الدخول
            </Link>
          </section>
        </div>
      </main>
    );
  }

  if (loadError || !profile) {
    return (
      <main
        dir="rtl"
        className="min-h-screen bg-[#F6F7F9] text-[15px] leading-relaxed text-[#111827]"
      >
        <div className="mx-auto max-w-[430px] px-4 py-6">
          <section className="rounded-2xl border border-red-100 bg-white p-4 text-center shadow-sm">
            <h1 className="mb-2 text-xl font-extrabold">مش قادرين نعرض البروفايل</h1>
            <p className="mb-4 text-[#6B7280]">
              {loadError ?? "مفيش بيانات متاحة دلوقتي."}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[48px] w-full rounded-xl border border-[#3B82F6] px-4 py-3 font-bold text-[#3B82F6] transition active:scale-[0.98]"
            >
              جرّب تاني
            </button>
          </section>
        </div>
      </main>
    );
  }

  const displayName =
    profile.full_name ?? profile.name ?? "طالب في FareShare";
  const rating = profile.rating ?? profile.rating_avg;
  const studentStatus = studentStatusMeta(profile.student_status);
  const driverStatus = driverStatusMeta(profile.driver_status);
  const isAdmin = profile.role_flags?.includes("admin") ?? false;
  const showStudentUpload =
    profile.student_status === "unverified" ||
    profile.student_status === "rejected";

  return (
    <main
      dir="rtl"
      className="min-h-screen bg-[#F6F7F9] text-[15px] leading-relaxed text-[#111827]"
    >
      <div className="mx-auto max-w-[430px] px-4 py-6">
        <header className="mb-4 flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-bold text-[#3B82F6]">FareShare</p>
            <h1 className="text-2xl font-extrabold">بروفايلك</h1>
          </div>
          <button
            type="button"
            onClick={logout}
            className="rounded-xl px-2 py-2 text-sm font-bold text-[#DC2626]"
          >
            خروج
          </button>
        </header>

        {preview && (
          <div className="mb-4 rounded-2xl border border-blue-100 bg-blue-50 p-4 text-[#3B82F6]">
            <strong>وضع المعاينة:</strong> البيانات دي تجريبية، وأي توثيق من هنا
            مش بيترفع أو بيتسجل بشكل حقيقي.
          </div>
        )}

        <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="mb-4 flex items-center gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-blue-100 text-2xl font-extrabold text-[#3B82F6]">
              {displayName.trim().charAt(0) || "ف"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-extrabold">{displayName}</h2>
                {isAdmin && (
                  <span className={`${chipBase} bg-violet-50 text-[#8B5CF6]`}>
                    أدمن
                  </span>
                )}
              </div>
              <p className="text-[#6B7280]">
                {profile.faculty ?? "الكلية مش مضافة"}
              </p>
            </div>
          </div>

          <div className="mb-4 flex items-center justify-between rounded-2xl bg-[#F6F7F9] p-4">
            <div>
              <p className="text-sm text-[#6B7280]">تقييمك من الرحلات</p>
              <p className="text-xl font-extrabold">
                {typeof rating === "number" && Number.isFinite(rating)
                  ? `${rating.toFixed(1)} ★`
                  : "لسه مفيش تقييم"}
              </p>
            </div>
            {typeof profile.rating_count === "number" && (
              <span className="text-sm text-[#6B7280]">
                {profile.rating_count} تقييم
              </span>
            )}
          </div>

          <dl className="space-y-4">
            <div>
              <dt className="text-sm text-[#6B7280]">الإيميل</dt>
              <dd dir="ltr" className="break-all text-right font-medium">
                {profile.university_email ?? sessionEmail ?? profile.email ?? "مش مضاف"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-[#6B7280]">رقم الموبايل</dt>
              <dd dir="ltr" className="text-right font-medium">
                {profile.phone_e164 ?? profile.phone ?? "مش مضاف"}
              </dd>
            </div>
          </dl>
        </section>

        <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          <h2 className="mb-4 text-lg font-extrabold">حالة الحساب</h2>
          <div className="flex flex-wrap gap-2">
            <span className={studentStatus.className}>{studentStatus.label}</span>
            <span className={driverStatus.className}>{driverStatus.label}</span>
          </div>
        </section>

        <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-extrabold">توثيق الطالب</h2>

          {profile.student_status === "verified" ? (
            <div className="rounded-2xl bg-green-50 p-4 text-[#16A34A]">
              بطاقتك الجامعية اتوثّقت. تمام، مش محتاج تعمل حاجة تانية.
            </div>
          ) : profile.student_status === "pending_review" ? (
            <div className="rounded-2xl bg-amber-50 p-4 text-[#D97706]">
              طلبك قيد المراجعة. هنحدّث الحالة هنا بعد ما يتراجع.
            </div>
          ) : (
            <p className="mb-4 text-[#6B7280]">
              صوّر بطاقة الجامعة بشكل واضح، وبحيث الاسم والصورة والبيانات يكونوا
              ظاهرين.
            </p>
          )}

          {latestSubmission && profile.student_status !== "verified" && (
            <div className="mt-4 rounded-2xl bg-[#F6F7F9] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold">آخر طلب توثيق</span>
                <span
                  className={
                    submissionStatusMeta(latestSubmission.status).className
                  }
                >
                  {submissionStatusMeta(latestSubmission.status).label}
                </span>
              </div>
              {latestSubmission.rejection_reason && (
                <p className="mt-2 text-[#DC2626]">
                  سبب الرفض: {latestSubmission.rejection_reason}
                </p>
              )}
            </div>
          )}

          {showStudentUpload && (
            <form
              onSubmit={handleStudentVerification}
              className="mt-4 rounded-t-3xl rounded-b-2xl border border-gray-100 bg-[#F6F7F9] p-4"
            >
              <label
                htmlFor="student-id-photo"
                className="mb-2 block font-bold"
              >
                صورة بطاقة الجامعة
              </label>
              <input
                ref={fileInputRef}
                id="student-id-photo"
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileChange}
                className="min-h-[48px] w-full rounded-xl border border-dashed border-[#3B82F6] bg-white p-4 text-sm file:ml-2 file:rounded-full file:border-0 file:bg-blue-50 file:px-4 file:py-2 file:font-bold file:text-[#3B82F6]"
              />

              {selectedFile && (
                <p className="mt-2 break-all text-sm text-[#6B7280]">
                  الملف المختار: {selectedFile.name}
                </p>
              )}

              <p className="mt-2 text-sm text-[#6B7280]">
                في النسخة الحالية بنسجّل مكان الملف وطلب التوثيق فقط؛ الرفع الفعلي
                للصورة هيتوصل مع تكامل التخزين.
              </p>

              {uploadError && (
                <p role="alert" className="mt-4 text-[#DC2626]">
                  {uploadError}
                </p>
              )}

              <button
                type="submit"
                disabled={uploading || !selectedFile}
                className="mt-4 min-h-[48px] w-full rounded-xl bg-[#3B82F6] px-4 py-3 font-bold text-white transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {uploading ? "بنسجّل الطلب..." : "ابعت طلب التوثيق"}
              </button>
            </form>
          )}

          {uploadSuccess && (
            <p
              aria-live="polite"
              className="mt-4 rounded-2xl bg-green-50 p-4 text-[#16A34A]"
            >
              {uploadSuccess}
            </p>
          )}

          {preview && generatedObjectKey && (
            <div className="mt-4 rounded-2xl bg-gray-50 p-4 text-xs text-[#6B7280]">
              <p className="mb-2 font-bold">مفتاح الملف التجريبي:</p>
              <p dir="ltr" className="break-all text-left">
                {generatedObjectKey}
              </p>
            </div>
          )}
        </section>

        {profile.driver_status === "verified" ? (
          <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-lg font-extrabold">عربياتك ورخصتك</h2>
            <p className="mb-4 text-[#6B7280]">
              راجع عربياتك وحالة توثيقها، واعرض رحلاتك من هنا.
            </p>
            <Link
              href="/driver/vehicles"
              className="block min-h-[48px] rounded-xl border border-[#3B82F6] px-4 py-3 text-center font-bold text-[#3B82F6] transition active:scale-[0.98]"
            >
              إدارة العربيات
            </Link>
          </section>
        ) : profile.driver_status === "pending_review" ? (
          <section className="mb-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
            <h2 className="mb-2 text-lg font-extrabold text-amber-900">
              طلب التسجيل كسائق قيد المراجعة
            </h2>
            <p className="text-[#6B7280]">
              استلمنا بيانات عربيتك ورخصتك. أول ما المراجعة تخلص هتتفتح لك
              أدوات السائق هنا.
            </p>
          </section>
        ) : (
          <section className="mb-4 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
            <h2 className="mb-2 text-lg font-extrabold">عندك عربية؟</h2>
            <p className="mb-4 text-[#6B7280]">
              سجّل كسائق واعرض الكراسي الفاضية في مشاويرك، واقسّم تكلفة الطريق
              مع طلبة زيك.
            </p>
            <Link
              href="/driver/vehicles"
              className="block min-h-[48px] rounded-xl bg-[#3B82F6] px-4 py-3 text-center font-bold text-white transition active:scale-[0.98]"
            >
              سجّل كسائق
            </Link>
          </section>
        )}

        <button
          type="button"
          onClick={logout}
          className="min-h-[48px] w-full rounded-xl border border-red-200 bg-white px-4 py-3 font-bold text-[#DC2626] transition active:scale-[0.98]"
        >
          تسجيل الخروج
        </button>
      </div>
    </main>
  );
}
