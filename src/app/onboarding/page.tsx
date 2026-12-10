"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  getAuth,
  getDb,
  getSessionUser,
  isBackendConfigured,
  type Campus,
  type Gender,
} from "@/lib/backend";

const FACULTIES = [
  "الهندسة",
  "إدارة الأعمال",
  "الصيدلة",
  "طب الأسنان",
  "الحاسبات والمعلومات",
  "أخرى",
] as const;

const GENDERS: ReadonlyArray<{ value: Gender; label: string }> = [
  { value: "male", label: "ذكر" },
  { value: "female", label: "أنثى" },
  { value: "unspecified", label: "مش حابب أقول" },
];

const PREVIEW_CAMPUS = {
  id: "preview-campus",
  name: "جامعة هليوبوليس",
  is_active: true,
} as Campus;

const inputClass =
  "tap w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-slate-950 placeholder:text-slate-400 focus:border-sky-500";

type AuthSessionUser = {
  name?: string | null;
};

function readSessionUser(sessionResult: unknown): AuthSessionUser | null {
  if (!sessionResult || typeof sessionResult !== "object") {
    return null;
  }

  const result = sessionResult as {
    data?: {
      // Round 16: getSession() puts the user at data.session.user, not
      // data.user (that shape belongs to the sign-in response).
      session?: { user?: AuthSessionUser | null } | null;
      user?: AuthSessionUser | null;
    } | null;
    user?: AuthSessionUser | null;
  };

  return (
    result.data?.session?.user ?? result.data?.user ?? result.user ?? null
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [faculty, setFaculty] = useState("");
  const [graduationYear, setGraduationYear] = useState("");
  const [gender, setGender] = useState<Gender | null>(null);
  const [phone, setPhone] = useState("");
  const [campus, setCampus] = useState<Campus | null>(null);
  const [campusLoading, setCampusLoading] = useState(true);
  const [campusError, setCampusError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [authChecking, setAuthChecking] = useState(isBackendConfigured());
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateProfile, setDuplicateProfile] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkAuth() {
      if (!isBackendConfigured()) {
        return;
      }

      let storedUserId: string | null = null;

      try {
        storedUserId = window.localStorage
          .getItem("fareshare_user_id")
          ?.trim() ?? null;
      } catch {
        storedUserId = null;
      }

      let accountUser: AuthSessionUser | null = null;

      try {
        const sessionResult = await getAuth()?.getSession();
        accountUser = readSessionUser(sessionResult);
      } catch {
        accountUser = null;
      }

      if (!active) {
        return;
      }

      if (!accountUser && !storedUserId) {
        router.replace("/auth?mode=signin&redirect=/onboarding");
        return;
      }

      setAuthChecking(false);

      const accountName = accountUser?.name?.trim();

      if (accountName) {
        setFullName((currentName) =>
          currentName.trim().length > 0 ? currentName : accountName,
        );
      }
    }

    void checkAuth();

    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    let active = true;

    async function loadCampus() {
      const db = getDb();

      if (!db) {
        if (active) {
          setPreviewMode(true);
          setCampus(PREVIEW_CAMPUS);
          setCampusLoading(false);
        }
        return;
      }

      try {
        const { data, error: queryError } = await db
          .from("campuses")
          .select("id,name,is_active")
          .eq("is_active", true)
          .limit(1)
          .maybeSingle();

        if (!active) {
          return;
        }

        if (queryError) {
          throw new Error(queryError.message);
        }

        const campusRow = data as Campus | null;

        if (!campusRow) {
          setCampusError("مش لاقيين حرم جامعي شغّال دلوقتي. جرّب تاني بعد شوية.");
        } else {
          setCampus(campusRow);
        }
      } catch {
        if (active) {
          setCampusError("معرفناش نجيب بيانات الجامعة. اتأكد من النت وافتح الصفحة تاني.");
        }
      } finally {
        if (active) {
          setCampusLoading(false);
        }
      }
    }

    void loadCampus();

    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDuplicateProfile(false);

    const cleanName = fullName.trim();
    const year = Number(graduationYear);
    const compactPhone = phone.trim().replace(/[\s()-]/g, "");
    const localPhone = compactPhone.startsWith("+20")
      ? compactPhone.slice(3)
      : compactPhone;
    const normalizedLocalPhone = localPhone.replace(/^0/, "");
    const normalizedPhone = `+20${normalizedLocalPhone}`;

    if (cleanName.length < 3) {
      setError("اكتب اسمك بالكامل عشان صحاب المشوار يعرفوك.");
      return;
    }

    if (!faculty) {
      setError("اختار كليتك من القايمة.");
      return;
    }

    if (!Number.isInteger(year)) {
      setError("اكتب سنة تخرج صح، زي 2027.");
      return;
    }

    if (year < 2024 || year > 2032) {
      setError("سنة التخرج لازم تكون بين 2024 و2032.");
      return;
    }

    if (!gender) {
      setError("اختار النوع عشان نكمّل.");
      return;
    }

    if (!/^\+20[0-9]{10}$/.test(normalizedPhone)) {
      setError("اكتب رقم صح يبدأ بـ +20، ومن غير مسافات.");
      return;
    }

    setSaving(true);

    try {
      if (previewMode) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 450);
        });
        setDone(true);
        return;
      }

      const db = getDb();

      if (!db || !campus) {
        setError("بيانات الجامعة لسه مش جاهزة. استنى ثواني وجرّب تاني.");
        return;
      }

      // Round 18: resolve identity from the live session FIRST (the R16/R17
      // pattern) — localStorage can hold a stale id after an account switch,
      // and the insert policy requires user_id = the signed-in user, so a
      // stale id fails with a generic error. localStorage is only a fallback.
      let userId: string | null = null;
      let userEmail: string | null = null;
      try {
        const sessionUser = await getSessionUser();
        userId = sessionUser?.id ?? null;
        userEmail = sessionUser?.email ?? null;
      } catch {
        // Fall back to the locally stored identity below.
      }
      if (!userId || !userEmail) {
        try {
          userId =
            userId ??
            window.localStorage.getItem("fareshare_user_id")?.trim() ??
            null;
          userEmail =
            userEmail ??
            window.localStorage.getItem("fareshare_user_email")?.trim() ??
            null;
        } catch {
          // keep whatever the session gave us
        }
      }
      if (!userId) {
        setError("مش لاقيين حسابك. سجّل دخول من الأول وجرّب تاني.");
        setSaving(false);
        return;
      }

      const { error: insertError } = await db.from("user_profiles").insert({
        user_id: userId,
        full_name: cleanName,
        faculty,
        graduation_year: year,
        gender,
        phone_e164: normalizedPhone,
        university_email: userEmail,
        campus_id: campus.id,
      });

      if (insertError) {
        throw insertError;
      }

      try {
        window.localStorage.setItem("fareshare_campus_id", campus.id);
      } catch {
        // Other pages can still resolve the campus from the profile.
      }

      setDone(true);
    } catch (caughtError: unknown) {
      // The Data API surfaces a unique-index violation as WRITE_CONFLICT
      // (no SQLSTATE), so match code + message — the same pattern profile
      // and vehicles use. The thrown insert error is a plain object, not
      // an Error instance, so read message off the object directly; the
      // old `throw new Error(insertError.message)` dropped the code and
      // the old message-only check missed WRITE_CONFLICT, so a duplicate
      // insert showed the generic error with no «كمّل للرئيسية» link.
      const err = caughtError as { code?: unknown; message?: unknown } | null;
      const code = err?.code;
      const details =
        typeof err?.message === "string" ? err.message.toLowerCase() : "";

      if (
        code === "23505" ||
        code === "WRITE_CONFLICT" ||
        /duplicate|unique|conflict/.test(details)
      ) {
        setError("الحساب ده عنده بيانات مسجّلة قبل كده. تقدر تكمّل للرئيسية.");
        setDuplicateProfile(true);
      } else {
        setError("مش قادرين نحفظ بياناتك دلوقتي. راجعها وجرّب تاني.");
      }
    } finally {
      setSaving(false);
    }
  }

  if (done) {
    const firstName = fullName.trim().split(/\s+/)[0];

    return (
      <div className="flex min-h-[70dvh] items-center px-5 py-8">
        <section className="w-full rounded-[2rem] border border-emerald-100 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-11 w-11" strokeWidth={2.2} aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-3xl font-black">تمام يا {firstName}!</h1>
          <p className="mt-3 text-sm leading-7 text-slate-600">
            {previewMode
              ? "دي كانت محاكاة في وضع المعاينة، فمفيش بيانات اتحفظت على السيرفر. تقدر تكمّل وتجرب باقي التطبيق."
              : "بياناتك اتحفظت. أهلاً بيك في فير شير! دلوقتي تقدر تطلب مشوارك وتقسّم التكلفة مع زمايلك. (ولو عندك عربية، تقدر تسجّل كسائق من حسابك في أي وقت.)"}
          </p>
          <Link
            href="/home"
            className="tap mt-6 flex w-full items-center justify-center rounded-2xl bg-sky-500 px-5 py-3.5 font-extrabold text-white"
          >
            يلا نلاقي مشوار
          </Link>
        </section>
      </div>
    );
  }

  if (authChecking) {
  return (
    <main className="mx-auto w-full max-w-[430px] px-4 py-8" aria-label="بنتحقق من حسابك">
      <div className="animate-pulse space-y-4">
        <div className="h-8 w-2/3 rounded-xl bg-slate-200" />
        <div className="h-4 w-1/2 rounded bg-slate-100" />
        <div className="h-12 rounded-xl bg-slate-100" />
        <div className="h-12 rounded-xl bg-slate-100" />
        <div className="h-12 rounded-xl bg-slate-100" />
      </div>
    </main>
  );
  }

  return (
    <div className="px-5 pb-8 pt-7">
      <div className="mb-6">
        <span className="text-sm font-bold text-sky-700">آخر خطوة وبس</span>
        <h1 className="mt-2 text-3xl font-black">عرّفنا على نفسك</h1>
        <p className="mt-2 text-sm leading-7 text-slate-600">
          المعلومات دي بتساعد طلبة الجامعة يتفقوا على المشوار بسهولة وثقة.
        </p>
      </div>

      {previewMode ? (
        <div className="mb-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-7 text-amber-900">
          <strong>وضع المعاينة:</strong> الباك إند مش متوصل، فهنكمّل الفورم
          ونحاكي نجاح الحفظ من غير ما نبعت أي بيانات.
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="fullName" className="mb-2 block text-sm font-bold">
            الاسم بالكامل
          </label>
          <input
            id="fullName"
            name="fullName"
            type="text"
            required
            autoComplete="name"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            placeholder="زي: مريم أحمد محمد"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="faculty" className="mb-2 block text-sm font-bold">
            الكلية
          </label>
          <select
            id="faculty"
            name="faculty"
            required
            value={faculty}
            onChange={(event) => setFaculty(event.target.value)}
            className={inputClass}
          >
            <option value="" disabled>
              اختار كليتك
            </option>
            {FACULTIES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="graduationYear" className="mb-2 block text-sm font-bold">
              سنة التخرج
            </label>
            <input
              id="graduationYear"
              name="graduationYear"
              type="number"
              required
              inputMode="numeric"
              min={2024}
              max={2032}
              dir="ltr"
              value={graduationYear}
              onChange={(event) => setGraduationYear(event.target.value)}
              placeholder="2027"
              className={`${inputClass} text-left`}
            />
          </div>

          <div>
            <span className="mb-2 block text-sm font-bold">الجامعة</span>
            <div className="tap flex w-full items-center rounded-2xl border border-slate-200 bg-slate-100 px-3 py-3 text-sm font-semibold text-slate-600">
              {campusLoading
                ? "بنجيب البيانات..."
                : (campus?.name ?? "جامعة هليوبوليس")}
            </div>
          </div>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-bold">النوع</legend>
          <div className="grid grid-cols-3 gap-2">
            {GENDERS.map((option) => (
              <label
                key={option.value}
                className={`tap flex cursor-pointer items-center justify-center gap-2 rounded-2xl border px-2 text-center text-xs font-bold transition ${
                  gender === option.value
                    ? "border-sky-500 bg-sky-50 text-sky-800"
                    : "border-slate-300 bg-white text-slate-600"
                }`}
              >
                <input
                  type="radio"
                  name="gender"
                  value={option.value}
                  checked={gender === option.value}
                  onChange={() => setGender(option.value)}
                  className="h-4 w-4 accent-sky-500"
                />
                {option.label}
              </label>
            ))}
          </div>
          <p className="mt-2 text-xs leading-5 text-slate-500">
            اختيارك بيساعدنا نطبّق تفضيلات الركوب زي رحلات ستات بس أو رجالة بس.
          </p>
        </fieldset>

        <div>
          <label htmlFor="phone" className="mb-2 block text-sm font-bold">
            رقم الموبايل
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
            dir="ltr"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="100 123 4567"
            className={`${inputClass} text-left`}
          />
          <p className="mt-2 text-xs leading-5 text-slate-500">
            بالكود الدولي +20. هنستخدمه للتنسيق بخصوص الرحلة بس.
          </p>
        </div>

        {campusError ? (
          <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm leading-6 text-red-700">
            {campusError}
          </p>
        ) : null}

        {error ? (
          <p
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-700"
          >
            {error}
          </p>
        ) : null}
        {duplicateProfile ? (
          <Link
            href="/home"
            className="mt-3 block text-center text-sm font-bold text-sky-600"
          >
            كمّل للرئيسية
          </Link>
        ) : null}

        <button
          type="submit"
          disabled={saving || campusLoading || campus === null}
          className="tap flex w-full items-center justify-center rounded-2xl bg-sky-500 px-5 py-3.5 font-extrabold text-white shadow-sm transition hover:bg-sky-600 disabled:opacity-60"
        >
          {saving ? "ثواني بنحفظ..." : "احفظ وكمّل"}
        </button>
      </form>
    </div>
  );
}
