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
  type KeyboardEvent,
} from "react";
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
  type UploadStage,
} from "@/lib/upload";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";
import { usePolling } from "@/lib/usePolling";
import {
  copyTextToClipboard,
  isShareAbortError,
  isShareInProgressError,
} from "@/lib/clipboard";
import {
  capCodePoints,
  stripInvisibleControls,
} from "@/lib/invisible-controls";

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
  "tap h-[56px] w-full rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-2,var(--fs-input-bg))] px-4 text-[16px] font-semibold text-[var(--fs-text)] placeholder:font-normal placeholder:text-[var(--fs-text-subtle)] outline-none transition focus:border-[var(--fs-brand)] focus:shadow-[var(--fs-shadow-focus)]";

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
  const [uploadStage, setUploadStage] = useState<UploadStage | null>(null);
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
  // time. Google = 3 steps
  // (name/faculty/gender), email = 4 (+ student ID).
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<"fwd" | "back">("fwd");
  const [idPreview, setIdPreview] = useState<string | null>(null);
  const [passShared, setPassShared] = useState<"idle" | "copied" | "shared">(
    "idle",
  );
  const [passShareError, setPassShareError] = useState(false);
  // Re-entry guard (receipt-share pattern): a double-tap while the
  // sheet is open rejects the second share with InvalidStateError,
  // and the copy fallback must not fire behind the open sheet.
  const passShareBusyRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const firstStepRenderRef = useRef(true);
  const authRunRef = useRef(0);
  const campusRunRef = useRef(0);
  const identityEpochRef = useRef(0);
  // Synchronous submit lock (2026-12-16): the button's disabled={saving}
  // is React state (stale same-tick) and Enter/button submit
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
      router.replace("/auth?mode=signin&next=/onboarding");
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
        window.localStorage.removeItem("fareshare_campus_id");
        window.localStorage.removeItem("fareshare_user_email");
        window.localStorage.removeItem("fareshare_auth_redirect");
        window.localStorage.removeItem("fareshare_preview_trip");
        window.localStorage.removeItem("fareshare_preview_intent");
        window.localStorage.removeItem("fareshare_preview");
        // #1352: TripLiveTracking's cross-tab keys embed the
        // tripId in the key name (fs-tracking-owner-<tripId> /
        // fs-tracking-stop-<tripId>); sweep both prefixes so
        // they do not outlive sign-out on a shared device.
        // Collect first: removing while iterating by index
        // skips keys.
        const trackingKeys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (
            key?.startsWith("fs-tracking-owner-") ||
            key?.startsWith("fs-tracking-stop-")
          ) {
            trackingKeys.push(key);
          }
        }
        for (const key of trackingKeys) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Best-effort hint cleanup.
      }
      try {
        // #1333: purge the sessionStorage commute draft (home
        // destination) so the next account on this tab never sees
        // it pre-filled. Separate try: one storage failing must
        // not skip the other. #1343: same for fs-scroll-positions,
        // whose route keys carry trip IDs; the event also clears
        // SmoothScroll's in-memory map so it cannot re-persist them
        // after this soft navigation.
        window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
        window.sessionStorage.removeItem("fareshare_commute_draft");
        window.sessionStorage.removeItem("fs-scroll-positions");
      } catch {
        // Best-effort draft cleanup.
      }
      // Re-check after the sign-out awaits: a submit that started while
      // they were in flight must not be redirected past saving/done,
      // and a superseded run must not redirect at all.
      if (!isCurrent() || silentBlocked()) {
        return;
      }
      router.replace("/auth?mode=signin&error=university_email&next=/onboarding");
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
    setPassShared("idle");
    setPassShareError(false);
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
  // Shared poller (#939): 15s visible-tab poll, failure backoff with
  // jitter, zero requests offline/hidden, immediate resume on
  // online/visible/focus; identity-epoch guarded so a poll started
  // before a cross-tab account switch can never flip the new
  // identity's screen; stops on a terminal decision (enabled gate).
  const { trigger: triggerDecisionCheck } = usePolling(
    async () => {
      const epoch = identityEpochRef.current;
      const isCurrent = () => identityEpochRef.current === epoch;
      try {
        const sessionUser = await getSessionUser();
        if (!isCurrent()) return true;
        if (!sessionUser?.id) return false;
        const db = getDb();
        if (!db) return false;
        const { data, error: queryError } = await db
          .from("user_profiles")
          .select("student_status")
          .eq("user_id", sessionUser.id)
          .maybeSingle();
        if (!isCurrent()) return true;
        if (queryError || !data) return false;
        if (data.student_status === "verified") {
          setDoneDecision("verified");
        } else if (data.student_status === "rejected") {
          setDoneDecision("rejected");
        }
        return true;
      } catch {
        // Silent: keep the pending screen; backoff retries.
        return false;
      }
    },
    {
      intervalMs: 15_000,
      enabled: done && !doneInstant && !previewMode && doneDecision === "pending",
      refreshOnFocus: true,
    },
  );
  useEffect(() => {
    const onPageShow = () => triggerDecisionCheck();
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, [triggerDecisionCheck]);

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

  function validateStep(index: number): string | null {
    // Judge the same value submit stores: stripped, then code
    // points. Unstripped, invisible controls counted toward both
    // bounds — 199 letters + 2 zero-width spaces blocked as too
    // long though the stored name is legal, and 2 letters +
    // invisibles passed this step only for submit to reject.
    // String.length is UTF-16 units: two emoji passed the
    // 3-character minimum.
    const stepName = stripInvisibleControls(fullName).trim();
    if (index === 0 && [...stepName].length < 3) {
      return "اكتب اسمك بالكامل (٣ حروف على الأقل) عشان صحاب المشوار يعرفوك.";
    }
    // Prefill from auth metadata can exceed the input's cap (it
    // never truncates a programmatic value); DB caps full_name at
    // 200 code points, so name the problem instead of a generic
    // insert failure.
    if (index === 0 && [...stepName].length > 200) {
      return "الاسم طويل أوي — اكتبه في ٢٠٠ حرف أو أقل.";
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
    return () => URL.revokeObjectURL(url);
  }, [idFile]);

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

    const cleanName = stripInvisibleControls(fullName).trim();

    if ([...cleanName].length < 3) {
      setStep(0);
      setError("اكتب اسمك بالكامل (٣ حروف على الأقل) عشان صحاب المشوار يعرفوك.");
      return;
    }

    if ([...cleanName].length > 200) {
      setStep(0);
      setError("الاسم طويل أوي — اكتبه في ٢٠٠ حرف أو أقل.");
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
    setUploadStage(null);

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
        // Re-prove identity around the awaits (same pattern as checkAuth
        // above): a cross-tab switch to a valid account between the
        // session read and here must not get the NEW account signed
        // out. Abort silently — the other tab owns the session now.
        const stillSameUser = async () => {
          if (!isCurrentIdentity()) return false;
          try {
            return (await getSessionUser())?.id === userId;
          } catch {
            return false;
          }
        };
        if (!(await stillSameUser())) return;
        await releasePushSubscription();
        if (!(await stillSameUser())) return;
        await getAuth()?.signOut();
        try {
          window.localStorage.removeItem("fareshare_user_id");
          window.localStorage.removeItem("fareshare_campus_id");
          window.localStorage.removeItem("fareshare_user_email");
          window.localStorage.removeItem("fareshare_auth_redirect");
          window.localStorage.removeItem("fareshare_preview_trip");
          window.localStorage.removeItem("fareshare_preview_intent");
          window.localStorage.removeItem("fareshare_preview");
          // #1352: TripLiveTracking's cross-tab keys embed the
          // tripId in the key name (fs-tracking-owner-<tripId> /
          // fs-tracking-stop-<tripId>); sweep both prefixes so
          // they do not outlive sign-out on a shared device.
          // Collect first: removing while iterating by index
          // skips keys.
          const trackingKeys: string[] = [];
          for (let i = 0; i < window.localStorage.length; i += 1) {
            const key = window.localStorage.key(i);
            if (
              key?.startsWith("fs-tracking-owner-") ||
              key?.startsWith("fs-tracking-stop-")
            ) {
              trackingKeys.push(key);
            }
          }
          for (const key of trackingKeys) {
            window.localStorage.removeItem(key);
          }
        } catch {
          // Best-effort cleanup; the session is already gone.
        }
        try {
          // #1333: purge the sessionStorage commute draft (home
          // destination) so the next account on this tab never sees
          // it pre-filled. Separate try: one storage failing must
          // not skip the other. #1343: same for fs-scroll-positions,
          // whose route keys carry trip IDs; the event also clears
          // SmoothScroll's in-memory map so it cannot re-persist them
          // after this soft navigation.
          window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
          window.sessionStorage.removeItem("fareshare_commute_draft");
          window.sessionStorage.removeItem("fs-scroll-positions");
        } catch {
          // Best-effort draft cleanup.
        }
        if (!isCurrentIdentity()) return;
        setError("لازم تدخل بإيميل الجامعة \u2066@hu.edu.eg\u2069.");
        setSaving(false);
        router.replace("/auth?mode=signin&error=university_email&next=/onboarding");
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
            "حسابك اتعمل وبياناتك اتحفظت، بس التفعيل الفوري ما كملش. افتح البروفايل وارفع صورة بطاقة الجامعة وهنراجعها.",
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
        setError("ارفع صورة بطاقة الجامعة (الـ ID) عشان نكمّل.");
        setSaving(false);
        return;
      }

      // Student ID upload right here in onboarding (Taha, 2026-12-10):
      // upload first, then profile + verification submission, so the
      // account lands in the admin review queue immediately.
      // Provisional key: if the browser cannot encode the picked type
      // (older Safari WebP), the upload lands under a truthful .png key
      // instead — record/clean up the actual key it returns/reports.
      let objectKey = verificationObjectKey(userId, "student_id", idFile);
      const uploaded = await uploadVerificationFile(idFile, objectKey, {
        onStage: setUploadStage,
        onActualKey: (key) => { objectKey = key; },
      });
      objectKey = uploaded.key;
      setUploadStage(null);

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
            mime_type: uploaded.mimeType,
            size_bytes: uploaded.sizeBytes,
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
            "حسابك اتعمل وبياناتك اتحفظت، بس صورة الـ ID ما اتبعتتش للمراجعة. افتح البروفايل وارفعها من هناك.",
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
          "الطلب اتسجل، بس حالة التوثيق ما اتحدّثتش. افتح البروفايل وشوف الحالة هناك، ولو ما اتغيّرتش بلّغ عن مشكلة من صفحة الأمان.",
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
  // WAI-ARIA radio pattern for the faculty/gender groups: one tab stop
  // (roving tabindex on the buttons below), arrow keys move focus and
  // select. RTL: ArrowLeft/ArrowDown = next, ArrowRight/ArrowUp = prev.
  const handleRadioKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const keys = ["ArrowDown", "ArrowLeft", "ArrowUp", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const group = event.currentTarget.closest('[role="radiogroup"]');
    if (!group) return;
    const radios = Array.from(
      group.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );
    const index = radios.indexOf(event.currentTarget);
    if (index < 0 || radios.length === 0) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? radios.length - 1
          : event.key === "ArrowDown" || event.key === "ArrowLeft"
            ? (index + 1) % radios.length
            : (index - 1 + radios.length) % radios.length;
    radios[next].focus();
    radios[next].click();
  };
  const ctaActive =
    "tap flex h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-[image:var(--fs-brand-grad)] px-5 text-[16px] font-bold text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)] transition active:scale-[0.985] disabled:opacity-60";
  const ctaIdle =
    "tap flex h-[56px] w-full items-center justify-center gap-2 rounded-2xl bg-[var(--fs-surface-3,var(--fs-surface-alt))] px-5 text-[16px] font-bold text-[var(--fs-text-muted)] transition active:scale-[0.985]";
  const firstName = fullName.trim().split(/\s+/)[0] ?? "";
  const facultyLabel =
    FACULTY_LABELS[faculty as (typeof FACULTIES)[number]] ?? faculty;

  if (done) {
    const instant = doneInstant && !previewMode;
    const approved = !instant && !previewMode && doneDecision === "verified";
    const rejected = !instant && !previewMode && doneDecision === "rejected";
    const arrived = instant || approved;
    return (
      <main className="mx-auto flex min-h-full w-full max-w-[430px] flex-col bg-[var(--fs-bg)]">
        <section aria-labelledby="onboarding-done-heading" className="flex flex-1 flex-col px-5 pb-8 pt-14">
          <div className="relative mx-auto w-fit">
            <div
              className={`flex h-16 w-16 items-center justify-center rounded-[20px] ${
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
              {previewMode
                ? "وضع المعاينة"
                : approved
                  ? "تم التفعيل"
                  : rejected
                    ? "البطاقة اترفضت — ارفع صورة جديدة"
                    : instant
                      ? "جاهز للانطلاق"
                      : "قيد المراجعة"}
            </span>
          </p>
          <h1 id="onboarding-done-heading" className="mt-4 text-center text-[26px] font-bold leading-[1.35] text-[var(--fs-text)]">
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
                  ? "الإدارة رفضت تفعيل حسابك بالبطاقة الحالية. ادخل على البروفايل: لو الإدارة سايبة سبب للرفض هتلاقيه هناك، وارفع صورة جديدة أوضح للبطاقة."
                  : doneInstant
                    ? "حسابك اتفعّل على طول عشان دخلت بإيميل الجامعة من Google، من غير صورة بطاقة ولا انتظار مراجعة. تقدر تدوّر على رحلات زمايلك وتحجز مقعدك على طول."
                : "بياناتك وصورة بطاقة الجامعة اتبعتوا وحسابك قيد المراجعة. الانضمام للرحلات ونشرها بيفتح بعد ما الإدارة تراجع البطاقة وتوافق وتفعّل حسابك، ولو اترفضت الصورة هتقدر ترفع واحدة جديدة من البروفايل. مفيش ميعاد ثابت لانتهاء المراجعة، ولو فضلت فاتح الصفحة دي الحالة هتتحدث هنا أول ما الإدارة تقرر."}
          </p>
          <div className="fs-ob-rise mx-auto mt-6 w-full max-w-[340px] rounded-[20px] border border-[var(--fs-border-subtle,var(--fs-border))] bg-[var(--fs-surface-1,var(--fs-surface))] p-4 text-start shadow-[var(--fs-shadow-card)]">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
                <CarFront className="h-6 w-6" strokeWidth={2.2} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-[15px] font-bold leading-6 text-[var(--fs-text)]">{fullName.trim()}</p>
                <p className="text-[12.5px] font-normal text-[var(--fs-text-muted)]">
                  كلية {facultyLabel}
                </p>
              </div>
              <span className="ms-auto shrink-0 rounded-full bg-[var(--fs-orange-soft)] px-2.5 py-1 text-[11.5px] font-semibold text-[var(--fs-brand-text)]">
                {previewMode
                  ? "معاينة"
                  : approved
                    ? "مفعّل"
                    : rejected
                      ? "مرفوض"
                      : instant
                        ? "جاهز للانطلاق"
                        : "قيد المراجعة"}
              </span>
            </div>
          </div>
          {/* The share text claims a ready permit — only true once
              activated (instant/approved). Pending, rejected and
              preview done screens must not offer it. */}
          {arrived ? (
          <>
          <button
            type="button"
            onClick={async () => {
              if (passShareBusyRef.current) return;
              passShareBusyRef.current = true;
              try {
                const text = `أنا ${firstName} من كلية ${facultyLabel}، جهزت تصريح مشواري على FareShare. مين راجع من الجامعة النهاردة؟`;
                const url = "https://fare-share.me";
                setPassShareError(false);
                if (navigator.share) {
                  try {
                    await navigator.share({ title: "FareShare", text, url });
                    setPassShared("shared");
                    return;
                  } catch (shareError) {
                    // Dismissing the share sheet is not a failure;
                    // stay silent (name-based check, lib/clipboard —
                    // plain Error objects from older webviews count
                    // too). A sheet already open elsewhere is silent
                    // too. Any other share failure falls through to
                    // copying so the invite still gets out.
                    if (
                      isShareAbortError(shareError) ||
                      isShareInProgressError(shareError)
                    ) {
                      return;
                    }
                  }
                }
                // Shared copy chain (Clipboard API + legacy fallback
                // for in-app webviews / non-secure contexts); the
                // copied text keeps the link the share payload would
                // have carried.
                const copyText = `${text}\n${url}`;
                if (await copyTextToClipboard(copyText)) {
                  setPassShared("copied");
                  return;
                }
                // fall through to the honest error below
                setPassShareError(true);
              } finally {
                passShareBusyRef.current = false;
              }
            }}
            aria-live="polite"
            className="tap mx-auto mt-3 flex min-h-[44px] items-center justify-center gap-2 px-4 py-2 text-[13.5px] font-semibold text-[var(--fs-brand-text)]"
          >
            <Share2 className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
            {passShared === "copied"
              ? "اتنسخ، ابعته لزمايلك"
              : passShared === "shared"
                ? "تمت المشاركة — شير تاني"
                : "شير التصريح مع زمايلك"}
          </button>
          {passShareError ? (
            <p
              role="alert"
              className="mx-auto mt-1 text-center text-[12.5px] font-semibold text-[var(--fs-danger)]"
            >
              مقدرناش نشارك أو ننسخ النص، جرّب تاني
            </p>
          ) : null}
          </>
          ) : null}
          <Link
            href={rejected ? "/profile" : "/home"}
            className={`${ctaActive} mt-auto`}
          >
            {previewMode
              ? "كمّل تجربة التطبيق"
              : rejected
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
          className="rounded-[20px] border border-[var(--fs-border-subtle,var(--fs-border))] bg-[var(--fs-surface-1,var(--fs-surface))] p-6 shadow-[var(--fs-shadow-card)]"
        >
          <p className="text-[14px] font-normal leading-[1.7] text-[var(--fs-text)]">
            {authCheckError}
          </p>
          <button
            type="button"
            onClick={() => {
              void checkAuth();
            }}
            className={`${ctaActive} mt-5`}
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
        className="mx-auto flex min-h-full w-full max-w-[430px] flex-col bg-[var(--fs-bg)]"
        aria-label="بنتحقق من حسابك"
      >
        <div className="flex-1 px-5 pt-14">
          <div className="animate-pulse motion-reduce:animate-none space-y-4" aria-hidden="true">
            <div className="h-8 w-2/3 rounded-xl bg-[var(--fs-surface-alt)]" />
            <div className="h-4 w-1/2 rounded bg-[var(--fs-surface-alt)]" />
            <div className="h-14 rounded-[18px] bg-[var(--fs-surface-alt)]" />
            <div className="h-14 rounded-[18px] bg-[var(--fs-surface-alt)]" />
          </div>
          <p role="status" className="mt-6 text-center text-[13.5px] font-medium text-[var(--fs-text-muted)]">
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
    "ارفع صورة كارنيه الجامعة",
  ];
  const stepSubs = [
    "اسمك إيه؟ ده اللي هيظهر لزمايلك وقت المشوار.",
    "بتظهر في ملفك، وبتساعد زمايلك يعرفوك قبل المشوار.",
    "بنستخدمه عشان نعرض لك المشاوير المناسبة ليك (زي «بنات بس» و«ولاد بس») وبيحدد المشاوير اللي تظهر لك حسب النوع.",
    "خطوة أمان نتأكد بيها إنك طالب في هليوبوليس. الصورة بتراجعها إدارة المنصة بس ومش بتظهر للطلبة.",
  ];

  return (
    <main className="mx-auto flex min-h-full w-full max-w-[430px] flex-col bg-[var(--fs-bg)]">
      <section aria-labelledby="onboarding-step-heading" className="flex flex-1 flex-col px-5 pb-5 pt-5">
        <div className="mb-5 flex items-center justify-between">
          {step > 0 ? (
            <button
              type="button"
              onClick={goBack}
              aria-label="ارجع للخطوة اللي قبلها"
              className="tap flex h-11 w-11 items-center justify-center rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface-1,var(--fs-surface))] text-[var(--fs-text)]"
            >
              <ChevronRight className="h-5 w-5" strokeWidth={2.6} aria-hidden="true" />
            </button>
          ) : (
            <span className="h-11 w-11" aria-hidden="true" />
          )}
          <span
            className="text-[13px] font-bold text-[var(--fs-text-muted)]"
            aria-hidden="true"
          >
            {arNum(step + 1)}/{arNum(totalSteps)}
          </span>
        </div>

        <div className="mb-7 flex items-center gap-1.5" aria-hidden="true">
          {Array.from({ length: totalSteps }, (_, i) => (
            <span
              key={i}
              className={`h-[5px] flex-1 rounded-full ${
                i <= step
                  ? "bg-[var(--fs-brand)]"
                  : "bg-[var(--fs-surface-3,var(--fs-surface-alt))]"
              }`}
            />
          ))}
        </div>

        <div aria-live="polite" className="sr-only">
          الخطوة {arNum(step + 1)} من {arNum(totalSteps)}
        </div>

        <form onSubmit={handleSubmit} noValidate className="flex flex-1 flex-col">
          <div
            key={step}
            className={direction === "fwd" ? "fs-ob-in-fwd" : "fs-ob-in-back"}
          >
            <h1
              id="onboarding-step-heading"
              ref={headingRef}
              tabIndex={-1}
              className="fs-ob-heading text-[26px] font-bold leading-[1.35] text-[var(--fs-text)]"
            >
              {stepHeadlines[step]}
            </h1>
            <p className="mb-6 mt-2 text-[14.5px] font-normal leading-[1.6] text-[var(--fs-text-muted)]">
              {stepSubs[step]}
            </p>

            {step === 0 && (googleInstant || previewMode) ? (
              <p className="fs-ob-rise mb-4 flex items-start gap-2 rounded-2xl bg-[var(--fs-teal-soft)] p-3.5 text-[13.5px] font-medium leading-6 text-[var(--fs-text)]">
                <ShieldCheck
                  className="mt-0.5 h-5 w-5 shrink-0 text-[var(--fs-accent-text)]"
                  strokeWidth={2.4}
                  aria-hidden="true"
                />
                {previewMode
                  ? "وضع المعاينة: دي محاكاة للخطوات، ومفيش بيانات هتتحفظ على السيرفر."
                  : "دخلت بإيميل الجامعة من Google، فبعد ما تكمّل الخطوات دي حسابك غالبًا هيتفعّل على طول من غير كارنيه ولا انتظار مراجعة — ولو التفعيل الفوري ما كملش، هنطلب صورة الكارنيه من البروفايل للمراجعة."}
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
                    onChange={(event) => {
                      // Cap by code points (DB char_length <= 200),
                      // not maxLength's UTF-16 units. IME
                      // composition left alone; capped on
                      // composition end below.
                      setFullName(
                        (event.nativeEvent as InputEvent).isComposing
                          ? event.target.value
                          : capCodePoints(event.target.value, 200),
                      );
                      if (error) setError(null);
                    }}
                    onCompositionEnd={(event) =>
                      setFullName(
                        capCodePoints(event.currentTarget.value, 200),
                      )
                    }
                    placeholder="زي: مريم أحمد محمد"
                    className={inputClass}
                  />
                  <p className="mt-2.5 min-h-5 text-[13.5px] font-medium text-[var(--fs-accent-text)]">
                    {firstName.length >= 2
                      ? `أهلاً يا ${firstName}`
                      : ""}
                  </p>
                </div>
              ) : null}

              {step === 1 ? (
                <div
                  role="radiogroup"
                  aria-label="الكلية"
                  className="flex flex-col gap-2.5"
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
                        tabIndex={selected || (!faculty && i === 0) ? 0 : -1}
                        onKeyDown={handleRadioKeyDown}
                        onClick={() => {
                          setFaculty(item);
                          if (error) setError(null);
                        }}
                        style={{ animationDelay: `${i * 55}ms` }}
                        className={`fs-ob-rise tap flex h-[58px] w-full items-center gap-3 rounded-2xl border px-4 text-start transition ${
                          selected
                            ? "border-[var(--fs-brand)] bg-[var(--fs-orange-soft)] shadow-[inset_0_0_0_1px_var(--fs-brand)]"
                            : "border-[var(--fs-border)] bg-[var(--fs-surface-1,var(--fs-surface))]"
                        }`}
                      >
                        <span
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                            selected
                              ? "bg-[var(--fs-surface-1,var(--fs-surface))] text-[var(--fs-brand-text)]"
                              : "bg-[var(--fs-surface-2,var(--fs-surface-alt))] text-[var(--fs-brand-text)]"
                          }`}
                        >
                          <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                        </span>
                        <span className="flex-1 text-[15.5px] font-semibold text-[var(--fs-text)]">
                          كلية {FACULTY_LABELS[item]}
                        </span>
                        <span
                          aria-hidden="true"
                          className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 ${
                            selected
                              ? "border-[var(--fs-brand)] bg-[var(--fs-brand)] text-[var(--fs-on-brand)]"
                              : "border-[var(--fs-border-strong,var(--fs-border))] text-transparent"
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" strokeWidth={3.2} />
                        </span>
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
                    {GENDERS.map((option, i) => {
                      const selected = gender === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          tabIndex={selected || (!gender && i === 0) ? 0 : -1}
                          onKeyDown={handleRadioKeyDown}
                          onClick={() => {
                            setGender(option.value);
                            if (error) setError(null);
                          }}
                          className={`tap relative flex min-h-[124px] flex-col items-start justify-between gap-1.5 rounded-[20px] border p-4 text-start transition ${
                            selected
                              ? "border-[var(--fs-brand)] bg-[var(--fs-orange-soft)] shadow-[inset_0_0_0_1px_var(--fs-brand)]"
                              : "border-[var(--fs-border)] bg-[var(--fs-surface-1,var(--fs-surface))]"
                          }`}
                        >
                          <span
                            className={`flex h-9 w-9 items-center justify-center rounded-[10px] ${
                              selected
                                ? "bg-[var(--fs-surface-1,var(--fs-surface))] text-[var(--fs-brand-text)]"
                                : "bg-[var(--fs-surface-2,var(--fs-surface-alt))] text-[var(--fs-text-muted)]"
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
                              ? "بنات بس والمختلطة متاحة"
                              : "ولاد بس والمختلطة متاحة"}
                          </span>
                          <span
                            aria-hidden="true"
                            className={`absolute left-3.5 top-3.5 flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 ${
                              selected
                                ? "border-[var(--fs-brand)] bg-[var(--fs-brand)] text-[var(--fs-on-brand)]"
                                : "border-[var(--fs-border-strong,var(--fs-border))] text-transparent"
                            }`}
                          >
                            <Check className="h-3.5 w-3.5" strokeWidth={3.2} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {gender === "female" ? (
                    <p className="fs-ob-rise mt-4 flex items-center gap-2 rounded-2xl bg-[var(--fs-teal-soft)] p-3.5 text-[13.5px] font-medium leading-6 text-[var(--fs-text)]">
                      <ShieldCheck
                        className="h-5 w-5 shrink-0 text-[var(--fs-accent-text)]"
                        strokeWidth={2.4}
                        aria-hidden="true"
                      />
                      أمانك أولوية: مشاوير «بنات بس» للبنات فقط و«المختلطة» متاحة ليكي، ومشاوير «ولاد بس» مش هتظهر لك
                    </p>
                  ) : gender === "male" ? (
                    <p className="fs-ob-rise mt-4 flex items-center gap-2 rounded-2xl bg-[var(--fs-orange-soft)] p-3.5 text-[13.5px] font-medium leading-6 text-[var(--fs-text)]">
                      <CarFront
                        className="h-5 w-5 shrink-0 text-[var(--fs-brand-text)]"
                        strokeWidth={2.4}
                        aria-hidden="true"
                      />
                      تمام، مشاوير «ولاد بس» و«المختلطة» متاحة ليك، ومشاوير «بنات بس» مش هتظهر لك
                    </p>
                  ) : null}
                </div>
              ) : null}

              {step === 3 ? (
                <div>
                  <label htmlFor="student-id" className="sr-only">
                    صورة بطاقة الجامعة (الـ ID)
                  </label>
                  {/* sr-only (not hidden/display:none) so keyboard users can
                      tab to the ID upload; peer-focus-visible ring on the
                      label below shows where focus is. Input must precede
                      the label for the peer selector to reach it. */}
                  <input
                    id="student-id"
                    name="student-id"
                    type="file"
                    accept={ID_IMAGE_ACCEPT}
                    className="peer sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0] ?? null;
                      // Reset unconditionally (avatar pattern): state holds
                      // the File, and identity invalidation clears that
                      // state without touching this input — a kept value
                      // would make re-picking the same photo fire no
                      // change event, leaving idFile null with no feedback.
                      event.target.value = "";
                      if (file && file.size > 10 * 1024 * 1024) {
                        setIdFile(null);
                        setError("الصورة كبيرة. اختار صورة ١٠ ميجا أو أقل.");
                        return;
                      }
                      if (
                        file &&
                        !isAllowedUploadFile(file, ID_IMAGE_MIME_TYPES)
                      ) {
                        setIdFile(null);
                        setError(
                          "نوع الصورة ده مش مدعوم. اختار صورة JPG أو PNG أو WebP أو HEIC/HEIF.",
                        );
                        return;
                      }
                      if (file) setError(null);
                      setIdFile(file);
                    }}
                  />
                  <label
                    htmlFor="student-id"
                    className={`tap relative block cursor-pointer overflow-hidden rounded-[20px] border-2 border-dashed transition peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--fs-brand)] peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-[var(--fs-bg)] ${
                      idFile
                        ? "border-[var(--fs-teal)]"
                        : "border-[var(--fs-border-strong,var(--fs-border))] bg-[var(--fs-surface-1,var(--fs-surface))]"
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
                        <span className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full bg-[var(--fs-surface)] px-3 py-1.5 text-[12px] font-semibold text-[var(--fs-accent-text)] shadow-[var(--fs-shadow-card)]">
                          <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                          الصورة اتختارت، دوس عشان تغيّرها
                        </span>
                      </span>
                    ) : (
                      <span className="flex min-h-[168px] flex-col items-center justify-center gap-1.5 px-4 py-6 text-center">
                        <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]">
                          <Camera className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
                        </span>
                        <span className="text-[15px] font-semibold text-[var(--fs-text)]">
                          صوّر أو اختار صورة الكارنيه
                        </span>
                        <span className="text-center text-[12px] font-normal leading-5 text-[var(--fs-text-muted)]">
                          اتأكد إن الاسم والكلية واضحين في الصورة
                          <br />
                          صورة بس (الـ PDF مش مقبول للكارنيه): JPG أو PNG أو WebP أو HEIC/HEIF — ١٠ ميجا أو أقل
                        </span>
                      </span>
                    )}
                  </label>
                </div>
              ) : null}
            </div>
          </div>

          {campusError ? (
            <div
              role="alert"
              className="mt-5 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-1,var(--fs-surface))] p-4 text-[13.5px] font-normal leading-6 text-[var(--fs-text)]"
            >
              {campusError}
              <button
                type="button"
                disabled={campusLoading}
                onClick={() => {
                  void loadCampus();
                }}
                className="tap mt-3 block min-h-[44px] rounded-xl bg-[var(--fs-brand)] px-4 py-2 text-[14px] font-bold text-[var(--fs-on-brand)] disabled:opacity-60"
              >
                جرّب تاني
              </button>
            </div>
          ) : null}

          {error ? (
            <p
              role="alert"
              className="fs-ob-rise mt-5 rounded-2xl border border-[var(--fs-danger)] bg-[var(--fs-surface-1,var(--fs-surface))] p-4 text-[13.5px] font-medium leading-6 text-[var(--fs-danger)]"
            >
              {error}
            </p>
          ) : null}
          {duplicateProfile ? (
            <Link
              href="/home"
              className="tap mt-3 flex min-h-[44px] items-center justify-center text-[13.5px] font-semibold text-[var(--fs-brand-text)]"
            >
              كمّل للرئيسية
            </Link>
          ) : null}

          <div className="fs-ob-cta-zone sticky bottom-0 mt-auto pt-6">
            {step < lastStep ? (
              <button
                type="button"
                onClick={goNext}
                aria-disabled={validateStep(step) ? true : undefined}
                className={validateStep(step) ? ctaIdle : ctaActive}
              >
                كمّل
                <ArrowLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={saving || campusLoading || campus === null}
                aria-busy={saving || undefined}
                aria-disabled={validateStep(step) ? true : undefined}
                className={
                  saving || campusLoading || campus === null || validateStep(step)
                    ? ctaIdle
                    : ctaActive
                }
              >
                {saving
                  ? previewMode
                    ? "ثواني، بنجهّز المعاينة…"
                    : googleInstant
                      ? "ثواني، بنفعّل حسابك…"
                      : uploadStage === "compressing"
                        ? "بنضغط صورة الكارنيه…"
                        : uploadStage === "uploading"
                          ? "بنرفع صورة الكارنيه…"
                          : "ثواني، بنبعت الكارنيه للمراجعة…"
                  : campusLoading
                    ? "ثواني، بنجهّز بيانات الجامعة…"
                    : campus === null
                      ? "بيانات الجامعة مش جاهزة"
                    : googleInstant
                    ? "فعّل حسابي وابدأ"
                    : idFile
                      ? "ابعت الكارنيه للمراجعة"
                      : "ارفع الكارنيه الأول عشان تبعت"}
                {!saving ? (
                  <ArrowLeft className="h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
                ) : null}
              </button>
            )}
          </div>
        </form>
      </section>
    </main>
  );
}
