"use client";

import {
  ArrowLeft,
  BriefcaseBusiness,
  Camera,
  CarFront,
  Check,
  ChevronRight,
  Cog,
  HeartPulse,
  House,
  IdCard,
  Pill,
  Mars,
  ShieldCheck,
  Sprout,
  Share2,
  Ticket,
  Venus,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import OnboardingJourney from "@/components/OnboardingJourney";
import "./onboarding.css";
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
  ID_IMAGE_ACCEPT,
  ID_IMAGE_MIME_TYPES,
  isAllowedUploadFile,
  uploadVerificationFile,
  verificationObjectKey,
} from "@/lib/upload";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";

// Taha (2026-12-10): HU faculties are exactly these five — no dentistry,
// no computers, no "other".
const FACULTIES = ["هندسة", "صيدلة", "علاج", "بزنس", "زراعة"] as const;
// Gemini logged-in review: display the full faculty name; the stored
// value stays «علاج» so existing profiles/filters keep matching.
const FACULTY_LABELS: Record<(typeof FACULTIES)[number], string> = {
  "هندسة": "هندسة",
  "صيدلة": "صيدلة",
  "علاج": "علاج طبيعي",
  "بزنس": "بزنس",
  "زراعة": "زراعة",
};

const GENDERS: ReadonlyArray<{ value: Gender; label: string }> = [
  { value: "male", label: "ذكر" },
  { value: "female", label: "أنثى" },
];

const PREVIEW_CAMPUS = {
  id: "preview-campus",
  name: "جامعة هليوبوليس",
  is_active: true,
} as Campus;

const FACULTY_ICONS: Record<(typeof FACULTIES)[number], LucideIcon> = {
  "هندسة": Cog,
  "صيدلة": Pill,
  "علاج": HeartPulse,
  "بزنس": BriefcaseBusiness,
  "زراعة": Sprout,
};

const inputClass =
  "tap h-[54px] w-full rounded-[14px] border-[1.5px] border-[var(--fs-border)] bg-[var(--fs-input-bg)] px-4 text-[16px] font-semibold text-[var(--fs-text)] placeholder:font-normal placeholder:text-[var(--fs-text-subtle)] outline-none transition focus:border-[var(--fs-brand)] focus:shadow-[var(--fs-shadow-focus)]";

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
  // Admin decision observed while the pending done screen stays open
  // (2026-12-16): verified/rejected flip the screen in place instead of
  // leaving a stale «قيد المراجعة» claim until manual reload.
  const [doneDecision, setDoneDecision] = useState<
    "pending" | "verified" | "rejected"
  >("pending");
  const [error, setError] = useState<string | null>(null);
  const [duplicateProfile, setDuplicateProfile] = useState(false);
  const [googleInstant, setGoogleInstant] = useState(false);
  // Step flow (Taha 2026-12-15 onboarding redesign): one question at a
  // time, car drives the canvas route as answers land. Google = 3 steps
  // (name/faculty/gender), email = 4 (+ student ID).
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<"fwd" | "back">("fwd");
  const [scrub, setScrub] = useState<number | null>(null);
  const [slidePct, setSlidePct] = useState(0);
  const [idPreview, setIdPreview] = useState<string | null>(null);
  const [scanKey, setScanKey] = useState(0);
  const [passShared, setPassShared] = useState(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const slideTrackRef = useRef<HTMLDivElement | null>(null);
  const slideDragRef = useRef<{ pointerId: number } | null>(null);
  const firstStepRenderRef = useRef(true);
  const authRunRef = useRef(0);
  const campusRunRef = useRef(0);
  const identityEpochRef = useRef(0);
  // Synchronous submit lock (2026-12-16): the button's disabled={saving}
  // is React state (stale same-tick) and slide-to-finish/Enter submit
  // through the form, so a double submit ran two concurrent flows —
  // double ID upload, duplicate profile insert, loser grafting its
  // duplicate error and clearing saving mid-flight.
  const submitLockRef = useRef<symbol | null>(null);
  // Latest form state for the silent tab-return re-check below: its
  // listeners and commit-time guards must read current values, not the
  // render that registered them.
  const formStateRef = useRef({ saving: false, done: false, previewMode: false, authChecking: false });
  formStateRef.current = { saving, done, previewMode, authChecking };

  const checkAuth = useCallback(async (silent = false) => {
    if (!isBackendConfigured()) {
      return;
    }

    // Retries supersede older runs, and the effect cleanup invalidates the
    // latest run on unmount so no late continuation can set state.
    const runId = ++authRunRef.current;
    const isCurrent = () => authRunRef.current === runId;
    const timeoutMarker = Symbol("getSession timeout");
    let sessionTimeout: number | undefined;

    // Silent (tab-return) runs never flash the checking skeleton or
    // unmount the in-progress form.
    if (!silent) {
      setAuthCheckError(null);
      setAuthChecking(true);
    }
    // A silent run that started before a submit must not redirect past
    // the saving/done screens when it resolves.
    const silentBlocked = () =>
      silent && (formStateRef.current.saving || formStateRef.current.done);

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
        if (isCurrent() && !silent) {
          setAuthCheckError(
            "التحقق من حسابك خد وقت أطول من المعتاد. اتأكد من النت وجرّب تاني.",
          );
          setAuthChecking(false);
        }
        return;
      }
      // A thrown getSession is a transient failure, not proof of
      // sign-out: a silent run keeps the form and lets the next tab
      // return retry instead of redirecting to /auth.
      if (silent) {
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
      if (silentBlocked()) {
        return;
      }
      router.replace("/auth?mode=signin&redirect=/onboarding");
      return;
    }

    // Defense in depth behind the OAuth callback: onboarding can never
    // create a profile for a non-university session.
    if (!isUniversityEmail(accountUser.email)) {
      if (!isCurrent() || silentBlocked()) {
        return;
      }
      await releasePushSubscription();
      // Re-verify between the awaits: a cross-tab account switch during
      // the push release must not get the NEW account signed out, and a
      // submit that started in the gap must not be signed out mid-flight
      // (the next tab-return re-check retries once it settles).
      if (!isCurrent() || silentBlocked()) {
        return;
      }
      let liveUser: AuthSessionUser | null = null;
      try {
        liveUser = readSessionUser(await getAuth()?.getSession());
      } catch {
        // Identity unverifiable: never sign out on a guess. Silent runs
        // retry on the next tab return; a mount run surfaces the error
        // screen instead of sticking on the skeleton.
        if (!silent && isCurrent()) {
          setAuthCheckError(
            "التحقق من حسابك خد وقت أطول من المعتاد. اتأكد من النت وجرّب تاني.",
          );
          setAuthChecking(false);
        }
        return;
      }
      if (!isCurrent() || silentBlocked() || liveUser?.id !== accountUser.id) {
        return;
      }
      await getAuth()?.signOut();
      try {
        window.localStorage.removeItem("fareshare_user_id");
        window.localStorage.removeItem("fareshare_user_email");
      } catch {
        // Best-effort hint cleanup.
      }
      // Re-check after the sign-out awaits: a submit that started while
      // they were in flight must not be redirected past saving/done,
      // and a superseded run must not redirect at all.
      if (!isCurrent() || silentBlocked()) {
        return;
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
            if (silentBlocked()) {
              return;
            }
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
    // A silent run that succeeds after a mount-timeout error screen must
    // clear that error, or render keeps showing it over the recovered
    // form until a manual retry.
    setAuthCheckError(null);
    setAuthChecking(false);
  }, [router]);

  useEffect(() => {
    void checkAuth();

    return () => {
      authRunRef.current += 1;
    };
  }, [checkAuth]);

  // Mid-form session refresh (2026-12-16): checkAuth ran only on mount
  // (and identity invalidation), so a session expiring — or a profile
  // completed on another device — while the form stays open was only
  // discovered at submit. Silent re-check on tab return, mirroring the
  // done-screen refresh below: checkAuth never writes faculty/gender/
  // idFile/step and fullName prefill is empty-only, so in-progress
  // input cannot be clobbered; silent mode skips the checking
  // skeleton, keeps the form on transient failure, and commit-time
  // guards stop a late resolve from redirecting past saving/done.
  // Campus is deliberately not reloaded (it nulls + flashes).
  useEffect(() => {
    let lastRunAt = 0;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const {
        saving: isSaving,
        done: isDone,
        previewMode: isPreview,
        authChecking: isChecking,
      } = formStateRef.current;
      // Never supersede the mount check: a silent timeout/transient
      // return does not clear authChecking, so the skeleton would stick.
      if (isSaving || isDone || isPreview || isChecking) return;
      const now = Date.now();
      if (now - lastRunAt < 2_000) return;
      lastRunAt = now;
      void checkAuth(true);
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [checkAuth]);

  // Cross-tab sign-out / account switch: the form below is the previous
  // account's personal data (name, faculty, gender, selected student-ID
  // photo) and handleSubmit inserts it under whoever the LIVE session
  // is at submit time — without this, the new account's profile could
  // be created with the previous person's details and their ID photo
  // submitted as the new account's verification document. The done
  // screen (previous person's name/pass) likewise persisted. Clear
  // everything identity-scoped synchronously, then re-run checkAuth,
  // which redirects guests, sends existing profiles home, and prefills
  // + sets googleInstant for the new identity. Campus is not
  // identity-scoped and stays.
  useAuthIdentityInvalidation(() => {
    identityEpochRef.current += 1;
    submitLockRef.current = null;
    setFullName("");
    setFaculty("");
    setGender(null);
    setIdFile(null);
    setError(null);
    setDuplicateProfile(false);
    setGoogleInstant(false);
    setDone(false);
    setDoneInstant(false);
    setDoneDecision("pending");
    setSaving(false);
    setStep(0);
    setDirection("fwd");
    setScrub(null);
    setSlidePct(0);
    setPassShared(false);
    void checkAuth();
  });

  // Pending done-screen decision refresh (2026-12-16, Gemini GO-WITH-
  // EDITS): the email-path done screen promised activation once the
  // admin approves, but never re-read student_status — approval or
  // rejection while the user stays on it left «قيد المراجعة» / «هستنى
  // التفعيل» stale until manual reload. Every other pending surface
  // already refreshes silently; this was the last one. Visible-tab
  // 15s poll + focus/visibility/pageshow return (burst-coalesced),
  // session-strict, identity-epoch + sequence guarded so a poll that
  // started before a cross-tab account switch can never flip the new
  // identity's screen; silent failure/session loss keeps the pending
  // screen untouched; polling stops on a terminal decision.
  useEffect(() => {
    if (!done || doneInstant || previewMode || doneDecision !== "pending") {
      return;
    }
    let seq = 0;
    let lastRunAt = 0;
    const checkDecision = async () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastRunAt < 2_000) return;
      lastRunAt = now;
      const runSeq = ++seq;
      const epoch = identityEpochRef.current;
      const isCurrent = () =>
        seq === runSeq && identityEpochRef.current === epoch;
      try {
        const sessionUser = await getSessionUser();
        if (!isCurrent() || !sessionUser?.id) return;
        const db = getDb();
        if (!db) return;
        const { data, error: queryError } = await db
          .from("user_profiles")
          .select("student_status")
          .eq("user_id", sessionUser.id)
          .maybeSingle();
        if (!isCurrent() || queryError || !data) return;
        if (data.student_status === "verified") {
          setDoneDecision("verified");
        } else if (data.student_status === "rejected") {
          setDoneDecision("rejected");
        }
      } catch {
        // Silent: keep the pending screen; the next tick retries.
      }
    };
    const timer = window.setInterval(() => void checkDecision(), 15_000);
    const onReturn = () => void checkDecision();
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    return () => {
      seq += 1;
      window.clearInterval(timer);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [done, doneInstant, previewMode, doneDecision]);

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
        // Preview defaults to the Google path (Gemini 2026-12-16):
        // 3 steps name/faculty/gender, no ID step. Real email
        // sessions still get 4 steps via checkAuth.
        if (!isBackendConfigured()) {
          setGoogleInstant(true);
        }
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

  // Campus-load recovery on tab return (2026-12-16): if the mount-time
  // campus fetch failed (offline / transient), the error + manual retry
  // only render on the last step and submit stays disabled
  // (campus === null) — a user who fixes their connection and returns
  // to the tab still had to find and tap retry. Auto-retry on
  // focus/visibility/pageshow return, but ONLY while campusError is
  // set: campus is already null then, so loadCampus's null + loading
  // flash cannot clobber a loaded campus or any form input (it writes
  // no faculty/gender/idFile/step/fullName). Never while saving, on
  // the done screen, or in preview; burst-coalesced like the silent
  // checkAuth return above. A failed retry re-sets campusError, so
  // the next tab return retries again; no interval, no retry loop.
  useEffect(() => {
    if (!campusError || campusLoading || saving || done || previewMode) {
      return;
    }
    let lastRunAt = 0;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastRunAt < 2_000) return;
      lastRunAt = now;
      void loadCampus();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("pageshow", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [campusError, campusLoading, saving, done, previewMode, loadCampus]);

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

  const totalSteps = googleInstant ? 3 : 4;
  const lastStep = totalSteps - 1;
  // Where the car sits on the route for each step (canvas projection).
  const stepProgress = googleInstant
    ? [0.1, 0.4, 0.68][Math.min(step, 2)]
    : [0.1, 0.36, 0.58, 0.8][Math.min(step, 3)];
  const finishProgress = googleInstant ? 1 : 0.88;

  function validateStep(index: number): string | null {
    if (index === 0 && fullName.trim().length < 3) {
      return "اكتب اسمك بالكامل عشان صحاب المشوار يعرفوك.";
    }
    if (index === 1 && !faculty) return "اختار كليتك عشان نكمّل.";
    if (index === 2 && !gender) return "اختار النوع عشان نكمّل.";
    if (index === 3 && !idFile) {
      return "ارفع صورة بطاقة الجامعة (الـ ID) عشان نكمّل.";
    }
    return null;
  }

  function goNext() {
    const problem = validateStep(step);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setDirection("fwd");
    setStep((s) => Math.min(s + 1, lastStep));
  }

  function goBack() {
    setError(null);
    setDirection("back");
    setSlidePct(0);
    setScrub(null);
    setStep((s) => Math.max(s - 1, 0));
  }

  // Focus the new step heading for keyboard/screen-reader users (not on
  // first render, so we never steal focus on page load).
  useEffect(() => {
    if (firstStepRenderRef.current) {
      firstStepRenderRef.current = false;
      return;
    }
    const id = window.setTimeout(() => headingRef.current?.focus(), 190);
    return () => window.clearTimeout(id);
  }, [step]);

  // ID preview object URL (revoked on change/unmount).
  useEffect(() => {
    if (!idFile) {
      setIdPreview(null);
      return;
    }
    const url = URL.createObjectURL(idFile);
    setIdPreview(url);
    setScanKey((k) => k + 1);
    return () => URL.revokeObjectURL(url);
  }, [idFile]);

  function slideTo(clientX: number) {
    const track = slideTrackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const thumb = 52;
    // RTL: the car starts at the right and drives left toward home.
    const pct = Math.min(
      1,
      Math.max(0, (rect.right - thumb / 2 - clientX) / (rect.width - thumb)),
    );
    setSlidePct(pct);
    setScrub(stepProgress + (finishProgress - stepProgress) * pct);
    return pct;
  }

  function onSlidePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (saving) return;
    slideDragRef.current = { pointerId: event.pointerId };
    event.currentTarget.setPointerCapture(event.pointerId);
    slideTo(event.clientX);
  }

  function onSlidePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (slideDragRef.current?.pointerId !== event.pointerId) return;
    slideTo(event.clientX);
  }

  function onSlidePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (slideDragRef.current?.pointerId !== event.pointerId) return;
    slideDragRef.current = null;
    const pct = slideTo(event.clientX);
    if (pct >= 0.92) {
      setSlidePct(1);
      setScrub(finishProgress);
      // Submit through the form so every existing guard still runs.
      event.currentTarget
        .closest("form")
        ?.requestSubmit();
    } else {
      setSlidePct(0);
      setScrub(null);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Entry check before any state clobber; validation below is fully
    // synchronous (no await), so acquiring after it passes leaves no
    // interleaving window for a second submit.
    if (submitLockRef.current) return;
    // If the account switches mid-submit, the invalidation above has
    // already reset the page for the new identity; this submit's late
    // continuations must not set done/error state on top of it.
    const submitEpoch = identityEpochRef.current;
    const isCurrentIdentity = () => identityEpochRef.current === submitEpoch;
    setError(null);
    setDuplicateProfile(false);

    const cleanName = fullName.trim();

    if (cleanName.length < 3) {
      setStep(0);
      setError("اكتب اسمك بالكامل عشان صحاب المشوار يعرفوك.");
      return;
    }

    if (!faculty) {
      setStep(1);
      setError("اختار كليتك عشان نكمّل.");
      return;
    }

    if (!gender) {
      setStep(2);
      setError("اختار النوع عشان نكمّل.");
      return;
    }

    if (!googleInstant && !idFile) {
      setStep(3);
      setError("ارفع صورة بطاقة الجامعة (الـ ID) عشان نكمّل.");
      return;
    }

    const lockToken = Symbol();
    submitLockRef.current = lockToken;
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

        if (!isCurrentIdentity()) return;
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
        if (!isCurrentIdentity()) return;
        setGoogleInstant(false);
        setStep(3);
        setSlidePct(0);
        setScrub(null);
        setError("ارفع صورة بطاقة الجامعة (الـ ID) عشان نكمّل.");
        setSaving(false);
        return;
      }

      // Student ID upload right here in onboarding (Taha, 2026-12-10):
      // upload first, then profile + verification submission, so the
      // account lands in the admin review queue immediately.
      const objectKey = verificationObjectKey(userId, "student_id", idFile);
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

      if (isCurrentIdentity()) setDone(true);
    } catch (caughtError: unknown) {
      if (!isCurrentIdentity()) return;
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
      if (submitLockRef.current === lockToken) submitLockRef.current = null;
      if (isCurrentIdentity()) setSaving(false);
    }
  }

  const arNum = (n: number) => n.toLocaleString("ar-EG");
  const firstName = fullName.trim().split(/\s+/)[0] ?? "";

  const journey = (phase: "form" | "instant" | "pending", progress: number) => (
    <div className="relative h-[200px] shrink-0 overflow-hidden">
      <OnboardingJourney
        progress={progress}
        scrub={phase === "form" ? scrub : null}
        firstName={firstName}
        faculty={faculty}
        gender={gender === "male" || gender === "female" ? gender : null}
        phase={phase}
      />
    </div>
  );

  if (done) {
    const instant = doneInstant && !previewMode;
    const approved = !instant && !previewMode && doneDecision === "verified";
    const rejected = !instant && !previewMode && doneDecision === "rejected";
    const arrived = instant || approved;
    return (
      <main className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col">
        {journey(arrived ? "instant" : "pending", arrived ? 1 : 0.88)}
        <section className="relative z-10 -mt-4 flex-1 fs-ob-sheet rounded-t-[24px] border-t border-[var(--fs-border)] px-5 pb-6 pt-3">
          <div className="relative mx-auto w-fit">
            <div
              className={`flex h-14 w-14 items-center justify-center rounded-full ${
                arrived
                  ? "bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]"
                  : "bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]"
              }`}
            >
              {arrived ? (
                <House className="h-8 w-8" strokeWidth={2} aria-hidden="true" />
              ) : (
                <IdCard className="h-8 w-8" strokeWidth={2} aria-hidden="true" />
              )}
            </div>
          </div>
          <p className="mt-3 text-center">
            <span
              className={`inline-block rounded-full px-3 py-1 text-[12px] font-semibold ${
                arrived
                  ? "bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]"
                  : "bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]"
              }`}
            >
              {approved
                ? "تم التفعيل"
                : rejected
                  ? "محتاج مراجعة البطاقة"
                  : instant
                    ? "جاهز للانطلاق"
                    : "قيد المراجعة"}
            </span>
          </p>
          <h1 className="mt-3 text-center text-[25px] font-bold leading-[1.35] text-[var(--fs-text)]">
            {approved
              ? `مبروك يا ${firstName}، حسابك اتفعّل!`
              : rejected
                ? `في مشكلة في تفعيل البطاقة يا ${firstName}`
                : instant
                  ? `وصلنا يا ${firstName}!`
                  : `تمام يا ${firstName}`}
          </h1>
          <p className="mx-auto mt-2 max-w-[330px] text-center text-[14px] font-normal leading-[1.7] text-[var(--fs-text-muted)]">
            {previewMode
              ? "دي كانت محاكاة في وضع المعاينة، فمفيش بيانات اتحفظت على السيرفر. تقدر تكمّل وتجرب باقي التطبيق."
              : approved
                ? "الإدارة راجعت بطاقة الجامعة ووافقت عليها. حسابك بقى مفعّل وجاهز تبدأ مشاويرك."
                : rejected
                  ? "الإدارة رفضت تفعيل حسابك بالبطاقة الحالية. ادخل على البروفايل عشان تشوف السبب وترفع صورة أوضح للبطاقة."
                  : doneInstant
                    ? "حسابك اتفعّل على طول عشان دخلت بإيميل الجامعة من Google، من غير صورة بطاقة ولا انتظار مراجعة. تقدر تدوّر على رحلات وتنضم لمجموعات زمايلك دلوقتي."
                : "بياناتك وصورة بطاقة الجامعة اتبعتوا. حسابك دلوقتي بانتظار التفعيل، أول ما الإدارة تراجع البطاقة وتوافق هيتفتح لك التطبيق وتقدر تدوّر على رحلات وتنضم لمجموعات زمايلك."}
          </p>
          {/* Personal commuter pass: the screenshot-worthy artifact. */}
          <div className="fs-ob-rise fs-ob-pass mx-auto mt-5 max-w-[340px] overflow-hidden rounded-[18px] border border-[var(--fs-border)] bg-[var(--fs-input-bg)] text-start">
            <div className="fs-ob-pass-head flex items-center gap-3 px-4 py-3 text-[var(--fs-text)]">
              <CarFront className="h-7 w-7" strokeWidth={2.3} aria-hidden="true" />
              <div>
                <p className="text-[14px] font-semibold leading-5">تصريح مشوار هليوبوليس</p>
                <p className="text-[12px] font-normal text-[var(--fs-text-muted)]">الجامعة ← البيت</p>
              </div>
              <span className="ms-auto rounded-full bg-[var(--fs-orange-soft)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--fs-brand-text)]">
                {faculty || "طالب"}
              </span>
            </div>
            <div className="space-y-1 px-4 py-3 text-[13.5px] font-normal text-[var(--fs-text)]">
              <p className="flex justify-between">
                <span className="text-[var(--fs-text-muted)]">الاسم</span>
                <span className="font-semibold">{fullName.trim()}</span>
              </p>
              <p className="flex justify-between">
                <span className="text-[var(--fs-text-muted)]">الكلية</span>
                <span className="font-semibold">{faculty}</span>
              </p>
              <p className="flex justify-between">
                <span className="text-[var(--fs-text-muted)]">الحالة</span>
                <span className="font-semibold">
                  {approved
                    ? "مفعّل"
                    : rejected
                      ? "مرفوض"
                      : instant
                        ? "جاهز للانطلاق"
                        : "قيد المراجعة"}
                </span>
              </p>
            </div>
            <div
              className="flex h-8 items-stretch justify-center gap-[3px] border-t border-dashed border-[var(--fs-border)] px-6 py-2"
              aria-hidden="true"
            >
              {Array.from({ length: 34 }, (_, i) => {
                const seed = `${fullName}${faculty}${i}`;
                let hash = 0;
                for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
                return (
                  <span
                    key={i}
                    className="rounded-sm bg-[var(--fs-text)]"
                    style={{ width: `${2 + (hash % 4)}px`, opacity: 0.5 }}
                  />
                );
              })}
            </div>
          </div>
          <button
            type="button"
            onClick={async () => {
              const text = `أنا ${firstName} من كلية ${faculty}، جهزت تصريح مشواري على FareShare. مين راجع من الجامعة النهاردة؟`;
              try {
                if (navigator.share) {
                  await navigator.share({ title: "FareShare", text, url: "https://fare-share.me" });
                } else {
                  await navigator.clipboard.writeText(text);
                }
                setPassShared(true);
              } catch {
                // User dismissed the share sheet; nothing to report.
              }
            }}
            className="tap mx-auto mt-3 flex items-center justify-center gap-2 px-4 py-2 text-[13.5px] font-semibold text-[var(--fs-brand-text)]"
          >
            <Share2 className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
            {passShared ? "اتنسخ، ابعته لزمايلك" : "شير التصريح مع زمايلك"}
          </button>
          <Link
            href={rejected ? "/profile" : "/home"}
            className="tap mt-4 flex h-[52px] w-full items-center justify-center gap-2 fs-ob-cta rounded-[14px] px-5 text-[16px] font-semibold text-[var(--fs-ink)]"
          >
            {rejected
              ? "افتح البروفايل وراجع السبب"
              : arrived
                ? "يلا بينا على المشاوير"
                : "فهمت، هستنى التفعيل"}
            <ArrowLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          </Link>
        </section>
      </main>
    );
  }

  if (authCheckError) {
    return (
      <main
        className="mx-auto w-full max-w-[430px] px-5 py-10"
        aria-label="مشكلة في التحقق من حسابك"
      >
        <div
          role="alert"
          className="rounded-[18px] border border-[var(--fs-border)] bg-[var(--fs-surface)] p-6 shadow-[var(--fs-shadow-card)]"
        >
          <p className="text-[14px] font-normal leading-[1.7] text-[var(--fs-text)]">
            {authCheckError}
          </p>
          <button
            type="button"
            onClick={() => {
              void checkAuth();
            }}
            className="tap mt-5 flex h-[50px] w-full items-center justify-center fs-ob-cta rounded-[14px] px-5 text-[15px] font-semibold text-[var(--fs-ink)]"
          >
            جرّب التحقق تاني
          </button>
        </div>
      </main>
    );
  }

  if (authChecking) {
    return (
      <main
        className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col"
        aria-label="بنتحقق من حسابك"
      >
        {journey("form", 0.1)}
        <div className="relative z-10 -mt-4 flex-1 fs-ob-sheet rounded-t-[24px] border-t border-[var(--fs-border)] px-5 pt-7">
          <div className="animate-pulse space-y-4" aria-hidden="true">
            <div className="h-8 w-2/3 rounded-xl bg-[var(--fs-surface-alt)]" />
            <div className="h-4 w-1/2 rounded bg-[var(--fs-surface-alt)]" />
            <div className="h-14 rounded-[18px] bg-[var(--fs-surface-alt)]" />
            <div className="h-14 rounded-[18px] bg-[var(--fs-surface-alt)]" />
          </div>
          <p className="mt-6 text-center text-[13.5px] font-medium text-[var(--fs-text-muted)]">
            ثواني، بنتأكد من حسابك…
          </p>
        </div>
      </main>
    );
  }

  const stepHeadlines = [
    "يلا نبدأ مشوارك",
    "بتدرس في كلية إيه؟",
    "أنت ولد ولا بنت؟",
    "صوّر كارنيه الجامعة",
  ];
  const stepSubs = [
    "اسمك إيه؟ ده اللي هيظهر لزمايلك وقت المشوار.",
    "عشان نوصّلك بزمايل كليتك ومواعيدهم قريبة منك.",
    "بنستخدمه عشان تقدر تختار تركب مع مين براحتك.",
    "خطوة أمان سريعة نتأكد بيها إنك طالب في هليوبوليس. الصورة بتتراجع ومش بتظهر للطلبة.",
  ];

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-56px)] w-full max-w-[430px] flex-col">
      <div className="relative">
        {journey("form", stepProgress)}
        <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4 pt-4">
          {step > 0 ? (
            <button
              type="button"
              onClick={goBack}
              aria-label="ارجع للخطوة اللي قبلها"
              className="tap flex h-10 w-10 items-center justify-center fs-ob-pill rounded-full border border-[var(--fs-border)] text-[var(--fs-text)]"
            >
              <ChevronRight className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
<span aria-hidden="true" />
        </div>
      </div>

      <section className="relative z-10 -mt-5 flex flex-1 flex-col rounded-t-[24px] border-t border-[var(--fs-border)] fs-ob-sheet px-5 pb-5 pt-3.5">
        {/* segmented progress + visible step label (Gemini polish) */}
        <div className="mb-3.5 flex items-center gap-2.5">
          <div className="flex flex-1 items-center gap-1.5" aria-hidden="true">
            {Array.from({ length: totalSteps }, (_, i) => (
              <span
                key={i}
                className={`h-[5px] flex-1 overflow-hidden rounded-full ${
                  i <= step
                    ? "bg-[var(--fs-brand)]"
                    : "bg-[var(--fs-surface-alt)]"
                }`}
              />
            ))}
          </div>
          <span className="shrink-0 text-[12px] font-bold leading-4 text-[var(--fs-brand-text)]">
            خطوة{" "}
            <span style={{ fontFamily: "system-ui, sans-serif" }}>
              {arNum(step + 1)}
            </span>{" "}
            من{" "}
            <span style={{ fontFamily: "system-ui, sans-serif" }}>
              {arNum(totalSteps)}
            </span>
          </span>
        </div>

        <div aria-live="polite" className="sr-only">
          الخطوة {arNum(step + 1)} من {arNum(totalSteps)}
        </div>

        {previewMode ? (
          <div className="mb-4 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-3.5 py-2.5 text-[12.5px] font-normal leading-5 text-[var(--fs-text-muted)]">
            <strong>وضع المعاينة:</strong> الباك إند مش متوصل، فهنكمّل الفورم
            ونحاكي نجاح الحفظ من غير ما نبعت أي بيانات.
          </div>
        ) : null}

        <form onSubmit={handleSubmit} noValidate className="flex flex-1 flex-col">
          <div
            key={step}
            className={direction === "fwd" ? "fs-ob-in-fwd" : "fs-ob-in-back"}
          >
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="fs-ob-heading text-[22px] font-bold leading-[1.3] text-[var(--fs-text)]"
            >
              {stepHeadlines[step]}
            </h1>
            <p className="mb-4 mt-1 text-[14px] font-normal leading-[1.5] text-[var(--fs-text-muted)]">
              {stepSubs[step]}
            </p>

            {step === 0 && googleInstant ? (
              <p className="fs-ob-rise mt-4 flex items-start gap-2 rounded-[14px] bg-[var(--fs-teal-soft)] p-3.5 text-[13.5px] font-medium leading-6 text-[var(--fs-text)]">
                <ShieldCheck
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--fs-accent-text)]"
                  strokeWidth={2.4}
                  aria-hidden="true"
                />
                دخلت بإيميل الجامعة من Google، فحسابك هيتفعّل على طول من غير
                كارنيه ولا انتظار مراجعة.
              </p>
            ) : null}

            <div>
              {step === 0 ? (
                <div>
                  <label htmlFor="fullName" className="sr-only">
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
                    onChange={(event) => {
                      setFullName(event.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="زي: مريم أحمد محمد"
                    className={inputClass}
                  />
                  <p className="mt-2.5 min-h-5 text-[13.5px] font-medium text-[var(--fs-accent-text)]">
                    {firstName.length >= 2
                      ? `أهلاً يا ${firstName}، عربيتك جاهزة قدام الجامعة`
                      : ""}
                  </p>
                </div>
              ) : null}

              {step === 1 ? (
                <div
                  role="radiogroup"
                  aria-label="الكلية"
                  className="grid grid-cols-2 gap-2.5"
                >
                  {FACULTIES.map((item, i) => {
                    const Icon = FACULTY_ICONS[item];
                    const selected = faculty === item;
                    return (
                      <button
                        key={item}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setFaculty(item);
                          if (error) setError(null);
                        }}
                        style={{ animationDelay: `${i * 55}ms` }}
                        className={`fs-ob-rise fs-ob-tile tap relative flex h-[54px] items-center gap-3 rounded-[14px] border-[1.5px] px-3.5 text-start ${
                          item === "زراعة" ? "col-span-2 justify-center" : ""
                        } ${
                          selected
                            ? "fs-ob-tile-pop border-[var(--fs-brand)] bg-[var(--fs-orange-soft)]"
                            : "border-[var(--fs-border)] bg-[var(--fs-input-bg)]"
                        }`}
                      >
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                            selected
                              ? "bg-[var(--fs-surface)] text-[var(--fs-brand-text)]"
                              : "bg-[var(--fs-surface-alt)] text-[var(--fs-brand-text)]"
                          }`}
                        >
                          <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                        </span>
                        <span className="whitespace-nowrap text-[15px] font-semibold text-[var(--fs-text)]">
                          {FACULTY_LABELS[item]}
                        </span>
                        {selected ? (
                          <span className="absolute left-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--fs-brand)] text-[var(--fs-ink)]">
                            <Check className="h-3.5 w-3.5" strokeWidth={3.2} aria-hidden="true" />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {step === 2 ? (
                <div>
                  <div
                    role="radiogroup"
                    aria-label="النوع"
                    className="grid grid-cols-2 gap-3"
                  >
                    {GENDERS.map((option) => {
                      const selected = gender === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => {
                            setGender(option.value);
                            if (error) setError(null);
                          }}
                          className={`fs-ob-tile tap relative flex min-h-[124px] flex-col items-start justify-between gap-1.5 rounded-[16px] border-[1.5px] p-3.5 text-start ${
                            selected
                              ? "fs-ob-tile-pop border-[var(--fs-brand)] bg-[var(--fs-orange-soft)]"
                              : "border-[var(--fs-border)] bg-[var(--fs-input-bg)]"
                          }`}
                        >
                          <span
                            className={`flex h-9 w-9 items-center justify-center rounded-[10px] ${
                              selected
                                ? "bg-[var(--fs-surface)] text-[var(--fs-brand-text)]"
                                : "bg-[var(--fs-surface-alt)] text-[var(--fs-text-muted)]"
                            }`}
                            aria-hidden="true"
                          >
                            {option.value === "female" ? (
                              <Venus className="h-6 w-6" strokeWidth={2.1} />
                            ) : (
                              <Mars className="h-6 w-6" strokeWidth={2.1} />
                            )}
                          </span>
                          <span className="text-[16px] font-bold text-[var(--fs-text)]">
                            {option.value === "female" ? "بنت" : "ولد"}
                          </span>
                          <span className={`text-[12px] font-medium leading-5 ${option.value === "female" ? "text-[var(--fs-accent-text)]" : "text-[var(--fs-text-muted)]"}`}>
                            {option.value === "female"
                              ? "مشاوير بنات بس"
                              : "كل المشاوير متاحة"}
                          </span>
                          {selected ? (
                            <span className="absolute left-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-[var(--fs-brand)] text-[var(--fs-ink)]">
                              <Check className="h-3.5 w-3.5" strokeWidth={3.2} aria-hidden="true" />
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                  {gender === "female" ? (
                    <p className="fs-ob-rise mt-4 flex items-center gap-2 rounded-[14px] bg-[var(--fs-teal-soft)] p-3.5 text-[13.5px] font-medium leading-6 text-[var(--fs-text)]">
                      <ShieldCheck
                        className="h-5 w-5 shrink-0 text-[var(--fs-accent-text)]"
                        strokeWidth={2.4}
                        aria-hidden="true"
                      />
                      أمانك أولوية، فلتر البنات بس بضغطة واحدة قبل كل مشوار
                    </p>
                  ) : gender === "male" ? (
                    <p className="fs-ob-rise mt-4 flex items-center gap-2 rounded-[14px] bg-[var(--fs-orange-soft)] p-3.5 text-[13.5px] font-medium leading-6 text-[var(--fs-text)]">
                      <CarFront
                        className="h-5 w-5 shrink-0 text-[var(--fs-brand-text)]"
                        strokeWidth={2.4}
                        aria-hidden="true"
                      />
                      تمام، كده نقدر نرتب لك المشاوير المناسبة
                    </p>
                  ) : null}
                </div>
              ) : null}

              {step === 3 ? (
                <div>
                  <label htmlFor="student-id" className="sr-only">
                    صورة بطاقة الجامعة (الـ ID)
                  </label>
                  <label
                    htmlFor="student-id"
                    className={`tap fs-ob-dropzone relative block cursor-pointer overflow-hidden rounded-[16px] border-2 border-dashed transition ${
                      idFile
                        ? "border-[var(--fs-teal)]"
                        : "border-[var(--fs-border)] bg-[var(--fs-input-bg)]"
                    }`}
                  >
                    {idPreview ? (
                      <span className="relative block">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={idPreview}
                          alt="معاينة صورة كارنيه الجامعة اللي اخترتها"
                          className="h-44 w-full object-cover"
                        />
                        <span
                          key={scanKey}
                          className="fs-ob-scan pointer-events-none absolute inset-x-3 h-1 rounded-full bg-[var(--fs-teal)] shadow-[0_0_18px_var(--fs-teal)]"
                          aria-hidden="true"
                        />
                        <span className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full bg-[var(--fs-surface)] px-3 py-1.5 text-[12px] font-semibold text-[var(--fs-accent-text)] shadow-[var(--fs-shadow-card)]">
                          <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                          الكارنيه جاهز، دوس عشان تغيّر الصورة
                        </span>
                      </span>
                    ) : (
                      <span className="flex min-h-[132px] flex-col items-center justify-center gap-1.5 px-4 py-4 text-center">
                        <span className="mb-1 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
                          <Camera className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
                        </span>
                        <span className="text-[15px] font-semibold text-[var(--fs-text)]">
                          صوّر أو اختار صورة الكارنيه
                        </span>
                        <span className="text-center text-[12px] font-normal leading-5 text-[var(--fs-text-muted)]">
                          اتأكد إن الاسم والكلية واضحين في الصورة
                        </span>
                      </span>
                    )}
                  </label>
                  <input
                    id="student-id"
                    name="student-id"
                    type="file"
                    accept={ID_IMAGE_ACCEPT}
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      if (file && file.size > 10 * 1024 * 1024) {
                        event.target.value = "";
                        setIdFile(null);
                        setError("الصورة كبيرة. اختار صورة أقل من ١٠ ميجا.");
                        return;
                      }
                      if (
                        file &&
                        !isAllowedUploadFile(file, ID_IMAGE_MIME_TYPES)
                      ) {
                        event.target.value = "";
                        setIdFile(null);
                        setError(
                          "نوع الصورة ده مش مدعوم. اختار صورة JPG أو PNG أو WebP أو HEIC.",
                        );
                        return;
                      }
                      if (file) setError(null);
                      setIdFile(file);
                    }}
                  />
                </div>
              ) : null}
            </div>
          </div>

          {/* Live trip ticket: compact strip on step 1, summary
              chips on the final step. Tap any piece to edit it. */}
          {step === 0 ? (
            <div className="mt-5 flex flex-wrap items-center gap-1.5 rounded-[14px] border border-[var(--fs-border)] bg-[var(--fs-input-bg)] px-3.5 py-2.5">
              <Ticket
                className="h-4 w-4 shrink-0 text-[var(--fs-brand-text)]"
                strokeWidth={2.4}
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-medium text-[var(--fs-text-muted)]">
                الجامعة ← البيت
              </span>
              {[
                { value: firstName, target: 0 },
                { value: faculty, target: 1 },
                {
                  value:
                    gender === "female"
                      ? "بنت"
                      : gender === "male"
                        ? "ولد"
                        : "",
                  target: 2,
                },
              ]
                .filter((chip) => chip.value)
                .map((chip) => (
                  <button
                    key={chip.target}
                    type="button"
                    onClick={() => {
                      setDirection(chip.target < step ? "back" : "fwd");
                      setStep(chip.target);
                    }}
                    className="fs-ob-rise rounded-full bg-[var(--fs-orange-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--fs-text)]"
                  >
                    {chip.value}
                  </button>
                ))}
            </div>
          ) : step === lastStep ? (
          <div className="fs-ob-rise fs-ob-ticket mt-3.5 rounded-[16px] border p-3.5">
            <p className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-[var(--fs-text)]">
              <Ticket
                className="h-4 w-4 text-[var(--fs-brand-text)]"
                strokeWidth={2}
                aria-hidden="true"
              />
              تذكرة مشوارك
              <span className="ms-auto text-[11.5px] font-normal text-[var(--fs-text-muted)]">
                الجامعة ← البيت
              </span>
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { label: "الاسم", value: fullName.trim(), target: 0 },
                { label: "الكلية", value: faculty, target: 1 },
                {
                  label: "النوع",
                  value:
                    gender === "female"
                      ? "بنت"
                      : gender === "male"
                        ? "ولد"
                        : "",
                  target: 2,
                },
                ...(googleInstant
                  ? []
                  : [
                      {
                        label: "الكارنيه",
                        value: idFile ? "جاهز للمراجعة" : "",
                        target: 3,
                      },
                    ]),
              ].map((row) => (
                <button
                  key={row.label}
                  type="button"
                  onClick={() => {
                    setDirection(row.target < step ? "back" : "fwd");
                    setStep(row.target);
                  }}
                  className="tap fs-ob-ticket-chip flex h-[38px] items-center justify-between gap-1.5 rounded-[10px] border px-2.5 text-[13px] transition hover:opacity-80"
                  aria-label={`${row.label}: ${row.value || "لسه"} — دوس عشان تعدّل`}
                >
                  <span
                    className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full ${
                      row.value
                        ? "bg-[var(--fs-teal)] text-white"
                        : "border border-dashed border-[var(--fs-border)]"
                    }`}
                    aria-hidden="true"
                  >
                    {row.value ? (
                      <Check className="h-3 w-3" strokeWidth={3} />
                    ) : null}
                  </span>
                  <span className="font-normal text-[var(--fs-text-muted)]">
                    {row.label}
                  </span>
                  <span
                    className={`font-semibold ${
                      row.value
                        ? "text-[var(--fs-text)]"
                        : "text-[var(--fs-brand-text)]"
                    }`}
                  >
                    {row.value || "لسه"}
                  </span>
                </button>
              ))}
            </div>
          </div>
          ) : null}


          {campusError && step === lastStep ? (
            <div
              role="alert"
              className="mt-5 rounded-[14px] border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-4 text-[13.5px] font-normal leading-6 text-[var(--fs-text)]"
            >
              {campusError}
              <button
                type="button"
                disabled={campusLoading}
                onClick={() => {
                  void loadCampus();
                }}
                className="tap mt-3 block rounded-xl bg-[var(--fs-brand)] px-4 py-2 text-[14px] font-semibold text-[var(--fs-ink)] disabled:opacity-60"
              >
                جرّب تاني
              </button>
            </div>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="fs-ob-rise mt-5 rounded-[14px] border border-[var(--fs-danger)] bg-[var(--fs-surface-alt)] p-4 text-[13.5px] font-medium leading-6 text-[var(--fs-danger)]"
            >
              {error}
            </p>
          ) : null}
          {duplicateProfile ? (
            <Link
              href="/home"
              className="tap mt-3 flex items-center justify-center text-[13.5px] font-semibold text-[var(--fs-brand-text)]"
            >
              كمّل للرئيسية
            </Link>
          ) : null}

          <div className={step < lastStep ? "fs-ob-cta-zone sticky bottom-0 mt-auto pt-5" : "mt-auto pt-6"}>
            {step < lastStep ? (
              <button
                type="button"
                onClick={goNext}
                className={`tap flex h-[52px] w-full items-center justify-center gap-2 fs-ob-cta rounded-[14px] px-5 text-[16px] font-semibold text-[var(--fs-ink)] transition ${
                  validateStep(step) ? "opacity-55" : "opacity-100"
                }`}
              >
                كمّل
                <ArrowLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : (
              <div>
                <div
                  ref={slideTrackRef}
                  role="slider"
                  aria-label={
                    googleInstant
                      ? "اسحب العربية للبيت"
                      : "اسحب العربية لبوابة المراجعة"
                  }
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(slidePct * 100)}
                  tabIndex={0}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      event.currentTarget.closest("form")?.requestSubmit();
                    }
                  }}
                  onPointerDown={onSlidePointerDown}
                  onPointerMove={onSlidePointerMove}
                  onPointerUp={onSlidePointerUp}
                  onPointerCancel={onSlidePointerUp}
                  className={`fs-ob-slide relative h-[54px] touch-none select-none overflow-hidden rounded-full border bg-[var(--fs-input-bg)] ${!googleInstant && !idFile ? "border-[var(--fs-border)] opacity-60" : "border-[rgba(255,150,5,0.45)]"}`}
                >
                  <span
                    className="absolute inset-y-0 right-0 bg-[var(--fs-orange-soft)]"
                    style={{ width: `${slidePct * 100}%` }}
                    aria-hidden="true"
                  />
                  <span className="absolute inset-0 flex items-center justify-center px-16 text-center text-[14px] font-semibold text-[var(--fs-text-muted)]">
                    {saving
                      ? "ثواني، بنحفظ بياناتك…"
                      : googleInstant
                        ? "اسحب العربية للبيت"
                        : idFile
                          ? "اسحب العربية لبوابة المراجعة"
                          : "ارفع الكارنيه الأول عشان تبعت"}
                  </span>
                  <span
                    className="absolute left-3 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-[var(--fs-teal-soft)] text-[var(--fs-accent-text)]"
                    aria-hidden="true"
                  >
                    {googleInstant ? (
                      <House className="h-5 w-5" strokeWidth={2.4} />
                    ) : (
                      <IdCard className="h-5 w-5" strokeWidth={2.4} />
                    )}
                  </span>
                  <span
                    className={`absolute top-1/2 flex h-[46px] w-[46px] -translate-y-1/2 items-center justify-center rounded-full fs-ob-slide-thumb text-[var(--fs-ink)] ${
                      slidePct === 0 && !saving ? "fs-ob-nudge" : ""
                    }`}
                    style={{
                      right: `calc(4px + ${slidePct} * (100% - 54px))`,
                    }}
                    aria-hidden="true"
                  >
                    <CarFront className="h-7 w-7" strokeWidth={2.3} />
                  </span>
                  {saving ? (
                    <span
                      className="fs-ob-shimmer pointer-events-none absolute inset-y-0 w-1/3 bg-[var(--fs-orange-soft)]"
                      aria-hidden="true"
                    />
                  ) : null}
                </div>
                {(googleInstant || idFile) && (
                <button
                  type="submit"
                  disabled={saving || campusLoading || campus === null}
                  className="tap mx-auto mt-1.5 flex items-center justify-center gap-1.5 px-4 py-2 text-[13.5px] font-semibold text-[var(--fs-brand-text)] underline-offset-4 hover:underline disabled:opacity-60"
                >
                  {saving
                    ? "ثواني بنحفظ..."
                    : googleInstant
                      ? "أو أكّد بضغطة واحدة"
                      : "أو ابعت الكارنيه بضغطة واحدة"}
                </button>
                )}
              </div>
            )}
          </div>
        </form>
      </section>
    </main>
  );
}
