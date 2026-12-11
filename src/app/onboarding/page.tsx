"use client";

import { CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { releasePushSubscription } from "@/lib/push";
import {
  getAuth,
  getDb,
  getSessionUser,
  googleProfileFromUser,
  isBackendConfigured,
  isUniversityEmail,
  type Campus,
  type Gender,
} from "@/lib/backend";
import {
  deleteVerificationFile,
  uploadVerificationFile,
} from "@/lib/upload";

// Taha (2026-12-10): HU faculties are exactly these five — no dentistry,
// no computers, no "other".
const FACULTIES = ["هندسة", "صيدلة", "علاج", "بزنس", "زراعة"] as const;

const GENDERS: ReadonlyArray<{ value: Gender; label: string }> = [
  { value: "male", label: "ذكر" },
  { value: "female", label: "أنثى" },
];

const PREVIEW_CAMPUS = {
  id: "preview-campus",
  name: "جامعة هليوبوليس",
  is_active: true,
} as Campus;

const inputClass =
  "tap w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-slate-950 placeholder:text-slate-400 focus:border-sky-500";

type AuthSessionUser = {
  id?: string;
  email?: string | null;
  name?: string | null;
  // Supabase stores the signup/Google name in user_metadata (full_name,
  // older accounts name) — there is no top-level .name on a Supabase user,
  // so reading only .name left onboarding asking for the name again.
  user_metadata?: {
    full_name?: string | null;
    name?: string | null;
    given_name?: string | null;
    family_name?: string | null;
    avatar_url?: string | null;
    picture?: string | null;
    email_verified?: boolean | string | null;
  } | null;
  app_metadata?: {
    provider?: string | null;
    providers?: string[] | null;
  } | null;
  identities?: Array<{
    provider?: string | null;
    identity_data?: AuthSessionUser["user_metadata"];
  }> | null;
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
  const [gender, setGender] = useState<Gender | null>(null);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [campus, setCampus] = useState<Campus | null>(null);
  const [campusLoading, setCampusLoading] = useState(true);
  const [campusError, setCampusError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  const [authChecking, setAuthChecking] = useState(isBackendConfigured());
  const [authCheckError, setAuthCheckError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);
  const [doneInstant, setDoneInstant] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicateProfile, setDuplicateProfile] = useState(false);
  const [googleInstant, setGoogleInstant] = useState(false);
  const authRunRef = useRef(0);
  const campusRunRef = useRef(0);

  const checkAuth = useCallback(async () => {
    if (!isBackendConfigured()) {
      return;
    }

    // Retries supersede older runs, and the effect cleanup invalidates the
    // latest run on unmount so no late continuation can set state.
    const runId = ++authRunRef.current;
    const isCurrent = () => authRunRef.current === runId;
    const timeoutMarker = Symbol("getSession timeout");
    let sessionTimeout: number | undefined;

    setAuthCheckError(null);
    setAuthChecking(true);

    let accountUser: AuthSessionUser | null = null;

    try {
      const sessionResult = await Promise.race([
        getAuth()?.getSession(),
        new Promise<never>((_, reject) => {
          sessionTimeout = window.setTimeout(() => {
            reject(timeoutMarker);
          }, 10_000);
        }),
      ]);
      accountUser = readSessionUser(sessionResult);
    } catch (caughtError) {
      if (caughtError === timeoutMarker) {
        // A hung getSession leaves auth state unknown; it is not a signed-out
        // session. Do not redirect, sign out, or clear stored hints here.
        if (isCurrent()) {
          setAuthCheckError(
            "التحقق من حسابك خد وقت أطول من المعتاد. اتأكد من النت وجرّب تاني.",
          );
          setAuthChecking(false);
        }
        return;
      }
      accountUser = null;
    } finally {
      if (sessionTimeout !== undefined) {
        window.clearTimeout(sessionTimeout);
      }
    }

    if (!isCurrent()) {
      return;
    }

    // Session-strict: only a live session decides; a stale stored id must
    // never skip the /auth redirect (same pattern as PRs #31-#40).
    if (!accountUser) {
      router.replace("/auth?mode=signin&redirect=/onboarding");
      return;
    }

    // Defense in depth behind the OAuth callback: onboarding can never
    // create a profile for a non-university session.
    if (!isUniversityEmail(accountUser.email)) {
      await releasePushSubscription();
      await getAuth()?.signOut();
      try {
        window.localStorage.removeItem("fareshare_user_id");
        window.localStorage.removeItem("fareshare_user_email");
      } catch {
        // Best-effort hint cleanup.
      }
      router.replace("/auth?mode=signin&error=university_email");
      return;
    }

    // A stored profile means onboarding already finished. Any query failure
    // falls through to the form: it must never redirect or block onboarding.
    const sessionUserId = accountUser.id;
    if (sessionUserId) {
      try {
        const db = getDb();
        if (db) {
          const { data: existingProfile, error: profileError } = await db
            .from("user_profiles")
            .select("user_id")
            .eq("user_id", sessionUserId)
            .maybeSingle();

          if (!isCurrent()) {
            return;
          }

          if (!profileError && existingProfile) {
            router.replace("/home");
            return;
          }
        }
      } catch {
        // The duplicate-submit handling remains the backstop on query failure.
      }
    }

    if (!isCurrent()) {
      return;
    }

    const googleProfile = googleProfileFromUser(accountUser);
    if (googleProfile.fullName) {
      setFullName((currentName) =>
        currentName.trim().length > 0 ? currentName : googleProfile.fullName as string,
      );
    }
    // Taha (2026-12-11 10:34): Google + @hu.edu.eg = instant activation,
    // no student-ID step. Set before clearing authChecking so the ID
    // field never flashes for Google users.
    setGoogleInstant(googleProfile.isGoogleUniversity);
    setAuthChecking(false);
  }, [router]);

  useEffect(() => {
    void checkAuth();

    return () => {
      authRunRef.current += 1;
    };
  }, [checkAuth]);

  const loadCampus = useCallback(async () => {
    // A retry invalidates any older request; cleanup invalidates the latest
    // request on unmount so late responses cannot restore a stale error.
    const runId = ++campusRunRef.current;
    const isCurrent = () => campusRunRef.current === runId;

    setCampusLoading(true);
    setCampusError(null);
    setCampus(null);

    const db = getDb();

    if (!db) {
      if (isCurrent()) {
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

      if (!isCurrent()) {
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
      if (isCurrent()) {
        setCampusError("معرفناش نجيب بيانات الجامعة. اتأكد من النت وجرّب تاني.");
      }
    } finally {
      if (isCurrent()) {
        setCampusLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadCampus();

    return () => {
      campusRunRef.current += 1;
    };
  }, [loadCampus]);

  // PR #56 oracle pattern for the duplicate branch below (same shape as
  // classifySubmissionInsertConflict in profile/vehicles, PR #80): the
  // duplicate matcher fires on ANY WRITE_CONFLICT, but the insert can also
  // fail RLS when the session expired (or the account switched) during the
  // S3 upload after the live-session check — and then no profile row exists.
  // Re-read the profile row first: a row proves a real duplicate; no row
  // means the insert never landed, so split by the live session — the oracle
  // round-trip just proved the network works, so reading the session here
  // is safe (not the rejected bare-catch check, PR #52 rule).
  async function classifyOnboardingDuplicate(
    userId: string,
  ): Promise<"duplicate" | "session" | "generic"> {
    try {
      const db = getDb();
      if (!db) return "generic";

      const oracle = await db
        .from("user_profiles")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (oracle.error) return "generic";
      if (oracle.data) return "duplicate";

      const live = await getSessionUser();
      if (!live || live.id !== userId) return "session";

      return "generic";
    } catch {
      return "generic";
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setDuplicateProfile(false);

    const cleanName = fullName.trim();

    if (cleanName.length < 3) {
      setError("اكتب اسمك بالكامل عشان صحاب المشوار يعرفوك.");
      return;
    }

    if (!faculty) {
      setError("اختار كليتك من القايمة.");
      return;
    }

    if (!gender) {
      setError("اختار النوع عشان نكمّل.");
      return;
    }

    if (!googleInstant && !idFile) {
      setError("ارفع صورة بطاقة الجامعة (الـ ID) عشان نكمّل.");
      return;
    }

    setSaving(true);

    // Session-strict identity (same pattern as PRs #31-#39): getSessionUser()
    // reads only the live session (no localStorage fallback) — a stale
    // stored id/email must never resurrect an expired session. Declared
    // outside the try so the catch can use userId for the duplicate oracle.
    let userId: string | null = null;
    let userEmail: string | null = null;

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

      // Re-derive the instant-activation path from the LIVE session at
      // submit time (account may have switched since mount). The database
      // independently enforces it from the auth identity.
      let instantActivation = false;
      try {
        const sessionUser = await getSessionUser();
        userId = sessionUser?.id ?? null;
        userEmail = sessionUser?.email ?? null;
        instantActivation = Boolean(sessionUser?.isGoogleUniversity);
      } catch {
        // Leave identity unset; the guard below reports the error.
      }
      if (!userId || !userEmail) {
        setError("مش لاقيين حسابك. سجّل دخول من الأول وجرّب تاني.");
        setSaving(false);
        return;
      }
      if (!isUniversityEmail(userEmail)) {
        await releasePushSubscription();
        await getAuth()?.signOut();
        setError("لازم تسجل بإيميل الجامعة hu.edu.eg.");
        setSaving(false);
        router.replace("/auth?mode=signin&error=university_email");
        return;
      }

      if (instantActivation) {
        // Google + @hu.edu.eg (Taha, 2026-12-11 10:34): no student-ID
        // photo, no review queue — the insert guard lands the profile
        // verified. Verify the stored status before promising it; if the
        // identity did not back it, fall back honestly to the ID path
        // from the profile page instead of a false done screen.
        const { data: inserted, error: insertError } = await db
          .from("user_profiles")
          .insert({
            user_id: userId,
            full_name: cleanName,
            faculty,
            gender,
            university_email: userEmail.trim().toLowerCase(),
            campus_id: campus.id,
          })
          .select("student_status")
          .single();

        if (insertError) {
          throw insertError;
        }

        let storedStatus = inserted?.student_status as string | undefined;
        if (storedStatus !== "verified") {
          const { data: flipped } = await db
            .from("user_profiles")
            .update({ student_status: "verified" })
            .eq("user_id", userId)
            .select("student_status");
          storedStatus = flipped?.[0]?.student_status as string | undefined;
        }

        if (storedStatus !== "verified") {
          setError(
            "حسابك اتعمل، بس التفعيل الفوري ما كملش. ارفع صورة بطاقة الجامعة من صفحة حسابك وهنراجعها.",
          );
          setSaving(false);
          return;
        }

        try {
          window.localStorage.setItem("fareshare_campus_id", campus.id);
        } catch {
          // Other pages can still resolve the campus from the profile.
        }

        setDoneInstant(true);
        setDone(true);
        return;
      }

      if (!idFile) {
        // Cross-tab account switch (Google → email/password) between mount
        // and submit: handleSubmit re-derives instantActivation from the
        // LIVE session, but googleInstant is mount-time state and hides
        // the ID field ({!googleInstant && (...)}). Without this sync the
        // error below demands an upload the UI never offers — a dead-end
        // until a manual reload (no reload affordance on the page).
        // Reveal the field (and drop the now-false Google banner) so the
        // user can actually upload.
        setGoogleInstant(false);
        setError("ارفع صورة بطاقة الجامعة (الـ ID) عشان نكمّل.");
        setSaving(false);
        return;
      }

      // Student ID upload right here in onboarding (Taha, 2026-12-10):
      // upload first, then profile + verification submission, so the
      // account lands in the admin review queue immediately.
      const objectKey = `verifications/${userId}/student_id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.jpg`;
      await uploadVerificationFile(idFile, objectKey);

      const { error: insertError } = await db.from("user_profiles").insert({
        user_id: userId,
        full_name: cleanName,
        faculty,
        gender,
        university_email: userEmail.trim().toLowerCase(),
        campus_id: campus.id,
      });

      if (insertError) {
        void deleteVerificationFile(objectKey);
        throw insertError;
      }

      const { error: submissionError } = await db
        .from("verification_submissions")
        .insert({
          user_id: userId,
          submission_type: "student_id",
          s3_object_key: objectKey,
          extracted_metadata: {
            original_file_name: idFile.name,
            mime_type: idFile.type || "image/jpeg",
            size_bytes: idFile.size,
          },
          status: "pending",
        });

      if (submissionError) {
        // The insert error may be a lost response AFTER the row landed
        // (a fetch rejection resolves with {error, data: null, status: 0}
        // — PR #96 finding), not a failed insert. Deleting the file
        // unconditionally would orphan a LIVE submission row: the admin
        // queue would hold a pending request whose ID image is gone
        // («عرض المستند» presigns a URL without an existence check, so it
        // 404s), the request could never be approved, and the user could
        // not re-upload (the profile pre-check + the one-pending index
        // block a second pending request, and re-submitting here hits the
        // duplicate branch). Oracle first (PR #56 pattern): a pending row
        // for this user+type can only be this attempt's row — the profile
        // insert runs first, so a prior submission is unreachable here,
        // and the one-pending index forbids a second one. If it exists,
        // keep the file and fall through to the status flip below (its
        // PR #118 check still guards the done screen); otherwise the
        // insert really failed and the file is orphaned.
        const oracle = await db
          .from("verification_submissions")
          .select("id")
          .eq("user_id", userId)
          .eq("submission_type", "student_id")
          .eq("status", "pending")
          .limit(1);
        if (!oracle.error && oracle.data && oracle.data.length > 0) {
          // Submission landed; continue to the status flip below.
        } else {
          // The insert failed, so the just-uploaded file is orphaned — clean
          // it up best-effort (PR #49 pattern: the submission row does not exist).
          void deleteVerificationFile(objectKey);
          // Profile exists; the ID can be re-uploaded from the profile page.
          setError(
            "حسابك اتعمل، بس صورة الـ ID ما اتبعتتش للمراجعة. ارفعها من صفحة حسابك.",
          );
          setSaving(false);
          return;
        }
      }

      // The done screen promises "pending activation" — only true if this
      // flip landed. The submission IS in the admin queue, so the request
      // will still be reviewed; but without the flip the home gate tells
      // the user to upload their ID again, contradicting the done screen.
      // Capture the result and check the row count (a resolved network
      // failure or an expired session returns 0 rows with no throw —
      // PR #96 finding), and on failure show the profile page's wording
      // for this exact flip instead of the false done screen.
      const { data: statusRows, error: statusError } = await db
        .from("user_profiles")
        .update({ student_status: "pending_review" })
        .eq("user_id", userId)
        .select("user_id");

      if (statusError || !statusRows || statusRows.length === 0) {
        setError(
          "الطلب اتسجل، بس حالة التوثيق ما اتحدّثتش. حدّث الصفحة ولو الحالة ما اتغيّرتش بلّغ عن مشكلة من صفحة الأمان.",
        );
        setSaving(false);
        return;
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
        // The duplicate branch matches ANY WRITE_CONFLICT, but the profile
        // insert can also fail RLS when the session expired (or the account
        // switched) during the S3 upload after the live-session check — and
        // then no profile row exists at all. Oracle first (PR #56 pattern).
        let outcome: "duplicate" | "session" | "generic" = "generic";
        if (userId) {
          try {
            outcome = await classifyOnboardingDuplicate(userId);
          } catch {
            outcome = "generic";
          }
        }

        if (outcome === "duplicate") {
          setError("الحساب ده عنده بيانات مسجّلة قبل كده. تقدر تكمّل للرئيسية.");
          setDuplicateProfile(true);
        } else if (outcome === "session") {
          setError("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
        } else {
          setError("مش قادرين نحفظ بياناتك دلوقتي. راجعها وجرّب تاني.");
        }
      } else if (/upload_url_failed:(401|403)/.test(details)) {
        setError("انتهت جلستك أو الحساب اتغيّر. سجّل دخول من الأول وجرّب تاني.");
      } else if (/upload/.test(details)) {
        setError("صورة الـ ID ما اترفعتش. جرّب صورة تانية أو نت أقوى وجرّب تاني.");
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
      <main className="flex min-h-[70svh] items-center px-5 py-8">
        <section className="w-full rounded-[2rem] border border-emerald-100 bg-white p-7 text-center shadow-sm">
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <CheckCircle2 className="h-11 w-11" strokeWidth={2.2} aria-hidden="true" />
          </div>
          <h1 className="mt-5 text-3xl font-black">تمام يا {firstName}!</h1>
          <p className="mt-3 text-sm leading-7 text-slate-600">
            {previewMode
              ? "دي كانت محاكاة في وضع المعاينة، فمفيش بيانات اتحفظت على السيرفر. تقدر تكمّل وتجرب باقي التطبيق."
              : doneInstant
                ? "حسابك اتفعّل على طول عشان دخلت بإيميل الجامعة من Google — من غير صورة بطاقة ولا انتظار مراجعة. تقدر تدوّر على رحلات وتنضم لمجموعات زمايلك دلوقتي."
                : "بياناتك وصورة بطاقة الجامعة اتبعتوا. حسابك دلوقتي بانتظار التفعيل — أول ما الإدارة تراجع البطاقة وتوافق، هيتفتح لك التطبيق وتقدر تدوّر على رحلات وتنضم لمجموعات زمايلك."}
          </p>
          <Link
            href="/home"
            className="tap mt-6 flex w-full items-center justify-center rounded-2xl bg-[#FF9605] px-5 py-3.5 font-extrabold text-[#171717]"
          >
            {doneInstant ? "يلا بينا على المشاوير" : "فهمت، هستنى التفعيل"}
          </Link>
        </section>
      </main>
    );
  }

  if (authCheckError) {
    return (
      <main
        className="mx-auto w-full max-w-[430px] px-4 py-8"
        aria-label="مشكلة في التحقق من حسابك"
      >
        <div
          role="alert"
          className="rounded-2xl border border-red-200 bg-red-50 p-5 text-red-700"
        >
          <p className="text-sm leading-7">{authCheckError}</p>
          <button
            type="button"
            onClick={() => {
              void checkAuth();
            }}
            className="tap mt-4 flex w-full items-center justify-center rounded-2xl bg-sky-500 px-5 py-3 font-extrabold text-white"
          >
            جرّب التحقق تاني
          </button>
        </div>
      </main>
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
    <main className="px-5 pb-8 pt-7">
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

      {googleInstant && (
        <div className="mb-5 rounded-2xl border border-[#2F3F44] bg-[#1A2326] p-4">
          <p className="font-bold text-[#F2F6F7]">دخلت بإيميل الجامعة من Google ✅</p>
          <p className="mt-1 text-sm leading-6 text-[#9BAEB3]">
            كده اتأكدنا إنك من الجامعة، فمش محتاج صورة بطاقة ولا انتظار
            مراجعة — حسابك هيتفعّل على طول. فاضل بس كليتك ونوعك. صورة
            البروفايل اختيارية، تقدر تحطها بنفسك بعدين لو حبيت.
          </p>
        </div>
      )}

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
            maxLength={200}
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

        <fieldset>
          <legend className="mb-2 text-sm font-bold">النوع</legend>
          <div className="grid grid-cols-2 gap-2">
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

        {!googleInstant && (
        <div>
          <label htmlFor="student-id" className="mb-2 block text-sm font-bold">
            صورة بطاقة الجامعة (الـ ID)
          </label>
          <label
            htmlFor="student-id"
            className="tap flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-white px-4 py-4 text-sm font-bold text-slate-600"
          >
            {idFile ? `✓ ${idFile.name}` : "📷 صوّر أو اختار صورة الـ ID"}
          </label>
          <input
            id="student-id"
            name="student-id"
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              if (file && file.size > 10 * 1024 * 1024) {
                event.target.value = "";
                setIdFile(null);
                setError("الصورة كبيرة. اختار صورة أقل من ١٠ ميجا.");
                return;
              }
              if (file) setError(null);
              setIdFile(file);
            }}
          />
          <p className="mt-2 text-xs leading-5 text-slate-500">
            هنستخدمها بس عشان نتأكد إنك طالب في الجامعة. ولو سجلت بـGoogle
            بإيميل الجامعة مش هتحتاجها أصلًا.
          </p>
        </div>
        )}

        {campusError ? (
          <div
            role="alert"
            className="rounded-2xl bg-red-50 p-4 text-sm leading-6 text-red-700"
          >
            <p>{campusError}</p>
            <button
              type="button"
              disabled={campusLoading}
              onClick={() => {
                void loadCampus();
              }}
              className="tap mt-3 rounded-xl bg-red-100 px-4 py-2 font-bold text-red-800 disabled:opacity-60"
            >
              جرّب تاني
            </button>
          </div>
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
    </main>
  );
}
