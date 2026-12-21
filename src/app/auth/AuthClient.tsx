"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Eye, EyeOff } from "lucide-react";
import {
  getAuth,
  getDb,
  isBackendConfigured,
  isUniversityEmail,
} from "@/lib/backend";
import { closeDeliveredNotifications } from "@/lib/push";
import { clearPageCache } from "@/lib/page-cache";
import {
  capCodePoints,
  stripInvisibleControls,
} from "@/lib/invisible-controls";

// localStorage can throw synchronously (private mode, quota, storage
// blocked). Every key written here is a shell-UI hint only — the
// session is authoritative, the same call /auth/callback already
// makes for its hint writes — so a failed hint write must never fail
// a sign-in that already succeeded, block the Google round-trip, or
// wedge preview entry with an unhandled rejection.
function storeHint(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Hint only; the session and navigation proceed without it.
  }
}

export default function AuthClient({
  initialMode,
  redirectTo,
  initialError = null,
}: {
  initialMode: "signin" | "signup";
  redirectTo: string | null;
  initialError?: string | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [forgotBusy, setForgotBusy] = useState(false);
  // Synchronous in-flight lock shared by submit / forgot / Google:
  // state + disabled only apply after re-render, so a same-tick double
  // tap (or Enter implicit submission) could re-enter a handler —
  // double reset emails hitting the 60s rate limit and overwriting
  // the success notice, or email submit racing the Google redirect.
  const authLockRef = useRef(false);
  const [error, setError] = useState<string | null>(initialError);
  const [notice, setNotice] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);

  // Password-recovery link lands here with #...&type=recovery and a
  // recovery session (Supabase). Show the set-new-password form.
  useEffect(() => {
    if (window.location.hash.includes("type=recovery")) setRecovery(true);
  }, []);
  const configured = isBackendConfigured();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (authLockRef.current) return;
    authLockRef.current = true;
    try {
      await submitAuth();
    } finally {
      authLockRef.current = false;
    }
  }

  async function submitAuth() {
    setError(null);
    setNotice(null);
    if (recovery) {
      const auth = getAuth();
      if (!auth) { setError("حصلت مشكلة في الاتصال بالخادم. جرّب تاني."); return; }
      // The form is noValidate (no native browser tooltips), so the
      // minLength/required rules the browser used to enforce are
      // checked here and reported in the themed Arabic error banner.
      // Code points, not UTF-16 units: four emoji are 8 units but
      // only 4 characters, so String.length let them pass the
      // 8-character rule and the server rejected them instead.
      if ([...password].length < 8) {
        setError("كلمة السر قصيرة أو ضعيفة. اختار كلمة سر أقوى، ٨ حروف على الأقل، وجرّب تاني.");
        return;
      }
      if (password !== confirmPassword) {
        setError("كلمة السر وتأكيدها مش زي بعض، راجعهم وحاول تاني.");
        return;
      }
      setBusy(true);
      try {
        const { error } = await auth.updatePassword(password);
        if (error) throw new Error(error.message ?? "update failed");
        // Never carry the just-set password into the sign-in form
        // below: it would sit prefilled (eye-revealable) on a shared
        // device after the user thinks they are done.
        setPassword("");
        setConfirmPassword("");
        setShowPassword(false);
        setRecovery(false);
        setNotice("كلمة السر اتغيّرت ✅ إنت مسجّل دخولك دلوقتي، كمّل من الصفحة الرئيسية — وكلمة السر الجديدة هي اللي هتستخدمها في أي دخول بعد كده.");
        setMode("signin");
      } catch (err) {
        // Expired/invalid recovery link: updateUser fails with
        // "Auth session missing!" (no session was ever established from the
        // dead link — SDK-verified, GoTrueClient _updateUser) — retrying the
        // same link can never succeed, and the forgot-password button is
        // hidden in recovery mode, so exit to sign-in and point at the
        // forgot flow instead of the generic retry. Network failures keep
        // the generic message (no "session missing" in them).
        const raw = err instanceof Error ? err.message : "";
        if (/session missing/i.test(raw)) {
          setPassword("");
          setConfirmPassword("");
          setShowPassword(false);
          setRecovery(false);
          setMode("signin");
          setNotice("رابط الاستعادة ده انتهت صلاحيته أو مش شغال. اكتب إيميلك الجامعي ودوس «نسيت كلمة السر؟» عشان يوصلك رابط جديد.");
          return;
        }
        setError(friendlyAuthError(err));
      } finally {
        setBusy(false);
      }
      return;
    }
    // Gemini v3: signup uses one password field + show/hide eye (no
    // confirm field), so no mismatch check here; recovery keeps confirm.
    // Round 13: the @hu.edu.eg rule was only copy text — enforce it here so
    // a non-university email is rejected before it reaches the backend.
    // The form is noValidate (no native browser tooltips), so the
    // required/minLength rules the browser used to enforce are
    // checked here, in field order, and reported in the themed
    // Arabic error banner. Sign-in deliberately does not enforce
    // the 8-char rule (older passwords may sit under it) — only
    // that a password was typed at all.
    const cleanName = stripInvisibleControls(name).trim();
    // Code points, not UTF-16 units: two emoji are 4 units but only
    // 2 characters, so String.length let a 2-glyph name pass the
    // 3-character rule (the 200 max already counts code points).
    if (mode === "signup" && [...cleanName].length < 3) {
      setError("اكتب اسمك بالكامل (٣ حروف على الأقل) عشان صحاب المشوار يعرفوك.");
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    // Exact predicate (#948), not endsWith: "@hu.edu.eg", "a b@hu.edu.eg"
    // and "a@b@hu.edu.eg" must fail here with the domain message, not at
    // the server as a misleading credentials/format error.
    if (!isUniversityEmail(cleanEmail)) {
      setError("الإيميل لازم ينتهي بـ \u2066@hu.edu.eg\u2069 — استخدم إيميلك الجامعي.");
      return;
    }
    // Code points, not UTF-16 units (see the recovery check above).
    if (mode === "signup" && [...password].length < 8) {
      setError("كلمة السر قصيرة أو ضعيفة. اختار كلمة سر أقوى، ٨ حروف على الأقل، وجرّب تاني.");
      return;
    }
    if (mode === "signin" && !password) {
      setError("اكتب كلمة السر عشان تكمّل.");
      return;
    }
    const auth = getAuth();
    if (!auth) {
      // getAuth() is also null when a configured backend failed to
      // initialize; only an unconfigured backend is true preview.
      // Never mark a configured-but-failed sign-in as preview or send
      // the user into onboarding as if authentication had succeeded.
      if (configured) {
        setError("حصلت مشكلة في الاتصال بالخادم. جرّب تاني.");
        return;
      }
      // Nothing reads fareshare_preview (preview is decided by
      // isBackendConfigured()) — never store the dead flag; purge
      // any stale value from an older build.
      storeHint("fareshare_preview", null);
      router.push("/onboarding");
      return;
    }
    setBusy(true);
    try {
      const { data, error } =
        mode === "signup"
          ? await auth.signUp.email({ email: cleanEmail, password, name: cleanName })
          : await auth.signIn.email({ email: cleanEmail, password });
      if (error) throw new Error(error.message ?? "auth failed");
      const userId = (data as { user?: { id?: string } } | null)?.user?.id;
      // #1366: purge the previous account's keys before writing the
      // new hint — the same set the sign-out sites clear. Sign-in
      // can follow session expiry or happen via /auth while another
      // account is still signed in on a shared device, and then the
      // new account would inherit the old campus hint, preview
      // trip, tracking keys, commute draft and scroll positions.
      // Unconditional: conditioning on the stored user_id hint
      // misses cases where that hint was already removed while the
      // other keys remain. Includes the legacy fareshare_user_email
      // (#1304, nothing reads it) and any stale saved Google
      // destination (this path's destination is the redirectTo
      // prop, never the stored key).
      // #1394: delivered push notifications carry the previous
      // account's name/destination/trip URL in the tray; close them
      // with the rest of the purge. Fire-and-forget, never blocks.
      // #1430: same for the SW page cache (visited-route history).
      closeDeliveredNotifications();
      clearPageCache();
      storeHint("fareshare_user_id", null);
      storeHint("fareshare_campus_id", null);
      storeHint("fareshare_user_email", null);
      storeHint("fareshare_auth_redirect", null);
      storeHint("fareshare_preview_trip", null);
      storeHint("fareshare_preview_intent", null);
      storeHint("fareshare_preview", null);
      try {
        // #1352: tracking keys embed the tripId in the key name;
        // sweep both prefixes, collecting before removing so index
        // iteration does not skip keys.
        const trackingKeys: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          if (
            key?.startsWith("fs-tracking-owner-") ||
            key?.startsWith("fs-tracking-stop-")
          ) {
            trackingKeys.push(key);
          }
        }
        for (const key of trackingKeys) storeHint(key, null);
      } catch {
        // Hint cleanup is best-effort; sign-in already succeeded.
      }
      try {
        // #1333/#1343: sessionStorage commute draft (home
        // destination) and scroll positions (trip route keys);
        // the event also clears SmoothScroll's in-memory map so it
        // cannot re-persist them after this soft navigation.
        window.dispatchEvent(new Event("fareshare:purge-scroll-positions"));
        window.sessionStorage.removeItem("fareshare_commute_draft");
        window.sessionStorage.removeItem("fs-scroll-positions");
      } catch {
        // Best-effort draft cleanup.
      }
      if (userId) storeHint("fareshare_user_id", userId);
      // Mirror /auth/callback: a saved redirect must not skip
      // onboarding. Signup with ?redirect=/driver/... landed on
      // driver pages with no profile (dead end), and sign-in by an
      // account that never finished onboarding went to /home/next
      // the same way. No profile row -> onboarding first; a failed
      // profile read keeps the old destination (onboarding itself
      // re-checks and bounces completed profiles to /home).
      let hasProfile = mode === "signin";
      if (userId) {
        const db = getDb();
        if (db) {
          const { data: profile, error: profileError } = await db
            .from("user_profiles")
            .select("user_id")
            .eq("user_id", userId)
            .maybeSingle();
          if (!profileError) hasProfile = Boolean(profile);
        }
      }
      if (!hasProfile) {
        router.push("/onboarding");
      } else {
        router.push(redirectTo ?? "/home");
      }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
    if (authLockRef.current) return;
    authLockRef.current = true;
    setForgotBusy(true);
    try {
      await requestReset();
    } finally {
      authLockRef.current = false;
      setForgotBusy(false);
    }
  }

  async function requestReset() {
    setError(null);
    setNotice(null);
    // Round 19: same cleanup as sign-in/sign-up — an untrimmed email
    // used to be sent as-is and fail silently while the UI claimed a
    // reset link was on its way.
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("اكتب إيميلك الجامعي الأول وبعدين دوس «نسيت كلمة السر؟» تاني.");
      return;
    }
    if (!isUniversityEmail(cleanEmail)) {
      setError("الإيميل لازم ينتهي بـ \u2066@hu.edu.eg\u2069 — اكتب إيميلك الجامعي اللي سجلت بيه.");
      return;
    }
    const auth = getAuth() as unknown as {
      requestPasswordReset?: (args: {
        email: string;
        redirectTo: string;
      }) => Promise<{ error?: { message?: string } | null }>;
    } | null;
    try {
      // لو دالة الاستعادة غائبة (أو الـauth نفسه null) نرمي خطأً بدل تخطّي
      // الطلب بصمت — حتى لا تظهر رسالة «هيوصلك رابط» الكاذبة بينما لم
      // يُرسل أي طلب أصلًا؛ الـcatch يعرض تعذّر الإرسال ومعه إدارة المنصة
      // كحل بديل بدلًا من رسالة النجاح الكاذبة.
      if (!auth?.requestPasswordReset) {
        throw new Error("requestPasswordReset unavailable");
      }
      const { error } = await auth.requestPasswordReset({
        email: cleanEmail,
        redirectTo: "/auth?mode=signin",
      });
      if (error) throw new Error(error.message ?? "reset failed");
      setNotice(
        "لو الإيميل ده مسجل عندنا، هيوصلك رابط تغيير كلمة السر على إيميلك الجامعي — بص كمان في الرسائل غير المرغوبة. لو موصلش حاجة، استنى دقيقة وجرّب تطلب رابط جديد، ولو لسه موصلش كلّم إدارة المنصة.",
      );
    } catch (err) {
      // Rate-limit 429: Supabase /auth/v1/recover has a per-user 60s window —
      // a second tap inside it returns "For security purposes, you can only
      // request this after 60 seconds" (code over_email_send_rate_limit).
      // That is a cooldown, not a broken flow: waiting + retrying works, so
      // name it instead of the admin notice.
      const raw = err instanceof Error ? err.message : "";
      if (/rate limit|after \d+ seconds/i.test(raw)) {
        setNotice("طلبت رابط استعادة من قريب. استنى دقيقة وجرّب تاني.");
        return;
      }
      setNotice(
        "معرفناش نبعت رابط الاستعادة دلوقتي. اتأكد من النت وجرّب تاني، ولو المشكلة مستمرة كلّم إدارة المنصة من إيميلك الجامعي وهنساعدك ترجع حسابك.",
      );
    }
  }

  async function handleGoogleSignIn() {
    if (authLockRef.current) return;
    authLockRef.current = true;
    try {
      await googleSignIn();
    } finally {
      authLockRef.current = false;
    }
  }

  async function googleSignIn() {
    setError(null);
    setNotice(null);
    const auth = getAuth();
    if (!auth) {
      setError(
        configured
          ? "حصلت مشكلة في الاتصال بالخادم. جرّب تاني."
          : "تسجيل Google مش متاح في وضع المعاينة. كمّل بالإيميل وكلمة السر تحت.",
      );
      return;
    }
    setGoogleBusy(true);
    try {
      // Preserve a safe in-app destination across the OAuth round-trip;
      // /auth/callback validates it again before navigating.
      if (redirectTo) {
        storeHint("fareshare_auth_redirect", redirectTo);
      } else {
        storeHint("fareshare_auth_redirect", null);
      }
      const { error: googleError, providerEnabled } = await auth.signIn.google();
      if (!providerEnabled) {
        setError("تسجيل Google مش متاح دلوقتي. سجّل بإيميلك الجامعي وكلمة السر تحت.");
        return;
      }
      if (googleError) throw new Error(googleError.message ?? "google sign-in failed");
      // Success normally navigates away to Google immediately.
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  }

  const inputCls = "fs-a-field";
  const labelCls = "fs-field-label";

  return (
    <main className="mx-auto w-full max-w-[460px] bg-[var(--fs-bg)] px-5 pb-12 pt-8 md:pt-12">
      <div className="fs-pop-in">
      <h1 className="text-[28px] leading-[1.3] text-[var(--fs-text)]" style={{ fontWeight: 800 }}>{recovery ? "عيّن كلمة سر جديدة" : "أهلاً بيك في فير شير"}</h1>
      <p className="mt-2 text-[14.5px] font-normal leading-[1.6] text-[var(--fs-text-muted)]">
        {recovery ? (
          "اكتب كلمة سر جديدة لحسابك (٨ حروف على الأقل). بعد الحفظ هتفضل مسجّل دخولك، وكلمة السر الجديدة هتكون لدخولك بعد كده."
        ) : (
          <>
            {mode === "signin" ? "ادخل" : "اعمل حساب"} بإيميلك الجامعي{" "}
            <bdi dir="ltr">@hu.edu.eg</bdi> — شبكة طلبة هليوبوليس بعد تفعيل
            حسابك، مشاوير من الجامعة للبيت.
          </>
        )}
      </p>
      {!configured && !recovery && (
        <p role="status" className="mt-4 rounded-2xl bg-[var(--fs-teal-soft)] px-4 py-3 text-sm leading-6 text-[var(--fs-accent-text)]">
          إنت في وضع المعاينة دلوقتي: الدخول بالإيميل هنا مش هيعمل حساب حقيقي ولا هيحفظ بياناتك، وتسجيل Google مش متاح في المعاينة.
        </p>
      )}
      {redirectTo && !recovery && (
        <p className="fs-field-hint mt-3">
          بعد الدخول هنرجّعك للصفحة اللي كنت رايح لها لو حسابك مكتمل — ولو لسه مش مكتمل، هتكمّل خطوات التفعيل الأول.
        </p>
      )}

      {!recovery && (<div className="fs-segmented mt-6 grid-cols-2" style={{ height: 52 }} role="group" aria-label="تسجيل الدخول أو حساب جديد">
        {(["signin", "signup"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => { setMode(m); setShowPassword(false); setError(null); setNotice(null); }}
            aria-pressed={mode === m}
            className="fs-segmented-btn h-11"
          >
            {m === "signin" ? "تسجيل الدخول" : "حساب جديد"}
          </button>
        ))}
      </div>)}

      {!recovery && (
        <>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={busy || googleBusy || forgotBusy}
            className="tap mt-4 flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl border border-[var(--fs-border-strong,var(--fs-border))] bg-[var(--fs-text)] px-4 text-[15px] font-bold text-[var(--fs-bg)] transition active:scale-[0.985] disabled:opacity-60"
            aria-busy={googleBusy}
            aria-label={googleBusy ? "بنحوّلك لـ Google…" : "كمّل بحساب الجامعة على Google"}
          >
            <GoogleMark />
            <span>{googleBusy ? "بنحوّلك لـ Google…" : "كمّل بحساب الجامعة على Google"}</span>
          </button>
          <p className="mt-2.5 text-center text-[11px] leading-[1.6] text-[var(--fs-text-muted)]">
            تفعيل فوري بعد اختيار الكلية والنوع — من غير رفع بطاقة طالب
          </p>
          <div className="mb-3 mt-4 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-[var(--fs-border)]" />
            <span className="text-xs font-medium text-[var(--fs-text-muted)]">أو بالإيميل وكلمة السر</span>
            <span className="h-px flex-1 bg-[var(--fs-border)]" />
          </div>
        </>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-3">
        {!recovery && mode === "signup" && (
          <div>
            <label htmlFor="auth-name" className={labelCls}>
              الاسم بالكامل
            </label>
            <input
              id="auth-name"
              name="name"
              autoComplete="name"
              className={inputCls}
              placeholder="مثال: أحمد محمد علي"
              // DB caps user_profiles.full_name at 200 code points
              // (char_length) and this name prefills onboarding from
              // auth metadata; cap by code points here (maxLength
              // counts UTF-16 units) so signup cannot plant a name
              // onboarding rejects. IME composition left alone;
              // capped on composition end below.
              minLength={3}
              value={name}
              onChange={(e) =>
                setName(
                  (e.nativeEvent as InputEvent).isComposing
                    ? e.target.value
                    : capCodePoints(e.target.value, 200),
                )
              }
              onCompositionEnd={(e) =>
                setName(capCodePoints(e.currentTarget.value, 200))
              }
              aria-describedby="auth-name-hint"
              required
            />
            <p id="auth-name-hint" className="fs-field-hint">٣ حروف على الأقل، و٢٠٠ حرف كحد أقصى.</p>
          </div>
        )}
        {!recovery && (<div>
          <label htmlFor="auth-email" className={labelCls}>
            الإيميل الجامعي
          </label>
          <input
            id="auth-email"
            name="email"
            className={inputCls}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            dir="ltr"
            placeholder="name@hu.edu.eg"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-describedby={mode === "signup" ? "auth-email-hint" : undefined}
            required
          />
          {mode === "signup" && (
            <p id="auth-email-hint" className="fs-field-hint">
              التسجيل بالإيميل وكلمة السر بيكمّل في خطوات تانية: تأكيد الاسم واختيار الكلية والنوع، وبعدها رفع صورة كارنيه الجامعة (صورة بس، الـ PDF مش مقبول للكارنيه) ومراجعة يدوية من الإدارة قبل التفعيل (الأسرع تدخل بحساب Google الجامعي فوق).
            </p>
          )}
        </div>)}
        <div className={recovery ? "grid grid-cols-1 gap-3" : undefined}>
        <div>
          <label htmlFor="auth-password" className={labelCls}>
            كلمة السر
          </label>
          <div className={!recovery ? "relative" : undefined}>
          <input
            id="auth-password"
            name="password"
            className={inputCls}
            style={!recovery ? { paddingLeft: 48 } : undefined}
            type={!recovery && showPassword ? "text" : "password"}
            autoComplete={
              recovery || mode === "signup"
                ? "new-password"
                : "current-password"
            }
            dir="auto"
            placeholder={
              recovery || mode === "signup" ? "٨ حروف على الأقل" : "كلمة السر"
            }
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={recovery || mode === "signup" ? "auth-password-hint" : undefined}
            required
            // minLength only when SETTING a password: on signin the
            // native constraint blocks submit before the server can
            // check the credential, locking out any account whose
            // password predates / sits under the 8-char UI rule.
            minLength={recovery || mode === "signup" ? 8 : undefined}
          />
          {!recovery && (
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-pressed={showPassword}
              aria-label={showPassword ? "إخفاء كلمة السر" : "إظهار كلمة السر"}
              className="tap absolute inset-y-0 left-0 flex w-11 items-center justify-center text-[var(--fs-text-muted)]"
            >
              {showPassword ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
            </button>
          )}
          </div>
          {(recovery || mode === "signup") && (
            <p id="auth-password-hint" className="fs-field-hint">
              اختار كلمة سر مختلفة عن كلمة سر إيميلك الجامعي{recovery ? " وعن كلمة سرك القديمة" : ""}.
            </p>
          )}
          {!recovery && mode === "signin" && (
            <button
              type="button"
              onClick={handleForgotPassword}
              aria-describedby="auth-forgot-hint"
              aria-busy={forgotBusy}
              disabled={busy || googleBusy || forgotBusy}
              className="tap mt-1 inline-flex min-h-[44px] items-center text-[13.5px] font-semibold text-[var(--fs-brand-text)] disabled:opacity-50"
            >
              {forgotBusy ? "بنبعت رابط الاستعادة…" : "نسيت كلمة السر؟"}
            </button>
          )}
          {!recovery && mode === "signin" && (
            <p id="auth-forgot-hint" className="fs-field-hint">
              لو نسيتها، اكتب إيميلك الجامعي فوق ودوس «نسيت كلمة السر؟» —
              لو الإيميل مسجل عندنا هيوصلك رابط تغييرها عليه.
            </p>
          )}
        </div>
        {recovery && (
          <div>
            <label htmlFor="auth-confirm" className={labelCls}>
              تأكيد كلمة السر
            </label>
            <input
              id="auth-confirm"
              name="confirm-password"
              className={inputCls}
              type="password"
              autoComplete="new-password"
              dir="auto"
              placeholder="اكتب كلمة السر تاني"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              aria-describedby="auth-confirm-hint"
              required
              minLength={8}
            />
            <p id="auth-confirm-hint" className="fs-field-hint">لازم تطابق كلمة السر الجديدة اللي كتبتها فوق بالظبط.</p>
          </div>
        )}
        </div>
        {error && (
          <p
            id="auth-error"
            role="alert"
            className="rounded-2xl border border-[var(--fs-danger)] bg-[var(--fs-surface)] px-4 py-3 text-sm leading-6 text-[var(--fs-danger)]"
          >
            {error}
          </p>
        )}
        {notice && (
          <p
            id="auth-notice"
            role="status"
            className="rounded-2xl bg-[var(--fs-teal-soft)] px-4 py-3 text-sm leading-6 text-[var(--fs-accent-text)]"
          >
            {notice}
          </p>
        )}
        <button
          type="submit"
          aria-busy={busy}
          disabled={busy || googleBusy || forgotBusy}
          className="tap fs-a-submit mt-1.5 h-[52px]"
        >
          {busy ? (recovery ? "بنعيّن كلمة السر…" : mode === "signin" ? "بندخّلك…" : "بنعمل حسابك…") : googleBusy ? "استنى… بنحوّلك لـ Google" : forgotBusy ? "استنى… بنبعت رابط الاستعادة" : recovery ? "عيّن كلمة السر الجديدة" : mode === "signin" ? "دخول" : "اعمل حساب"}
        </button>
      </form>

      {!recovery && (
        <p className="mt-5 text-center text-[14px] font-medium text-[var(--fs-text-muted)]">
          {mode === "signin" ? "معندكش حساب؟" : "عندك حساب بالفعل؟"}{" "}
          <button
            type="button"
            onClick={() => {
              setMode(mode === "signin" ? "signup" : "signin");
              setShowPassword(false);
              setError(null);
              setNotice(null);
            }}
            className="tap inline-flex min-h-[44px] items-center px-1 font-bold text-[var(--fs-brand-text)] underline underline-offset-[3px]"
          >
            {mode === "signin" ? "اعمل حساب جديد" : "سجّل دخول"}
          </button>
        </p>
      )}

      {!recovery && (
        <p className="mt-4 text-center text-[12.5px] leading-[1.7] text-[var(--fs-text-muted)]">
          بالدخول أو إنشاء الحساب إنت موافق على{" "}
        <Link href="/terms" className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[var(--fs-brand-text)] underline underline-offset-[3px]">
          شروط الاستخدام
        </Link>{" "}
        <span className="whitespace-nowrap">
          و
          <Link href="/privacy" className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[var(--fs-brand-text)] underline underline-offset-[3px]">
            سياسة الخصوصية
          </Link>
          .
        </span>
        </p>
      )}
      </div>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="21" height="21" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
    </svg>
  );
}

function friendlyAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const msg = raw.toLowerCase();
  if (msg.includes("apikey") || msg.includes("sigv4") || msg.includes("invalid_credential")) {
    return "حصلت مشكلة في اتصال التطبيق بالخادم. جرّب تاني بعد شوية، ولو اتكررت كلّم إدارة المنصة.";
  }
  if (msg.includes("invalid email or password") || msg.includes("invalid_email_or_password") || msg.includes("credentials")) {
    return "الإيميل أو كلمة السر مش صح. راجعهم وجرّب تاني، ولو حسابك معمول بحساب الجامعة على Google ادخل بيه بدل كلمة السر.";
  }
  if (msg.includes("invalid email") || msg.includes("email address is invalid") || msg.includes("unable to validate email")) {
    return "صيغة الإيميل مش صح. راجع إيميلك الجامعي وجرّب تاني.";
  }
  if (msg.includes("already exists") || msg.includes("user_already_exists") || msg.includes("already registered")) {
    return "الحساب ده موجود أصلًا بالإيميل ده. جرّب تسجيل الدخول بدل إنشاء حساب، ولو عملته بحساب الجامعة على Google كمّل بيه فوق.";
  }
  if (msg.includes("banned") || msg.includes("user_banned")) {
    return "الحساب ده موقوف حاليًا ومش هيقدر يسجّل دخول. كلّم إدارة المنصة من إيميلك الجامعي لو شايف إن ده غلط.";
  }
  if (msg.includes("signups not allowed") || msg.includes("signup_disabled") || msg.includes("signups are disabled")) {
    return "إنشاء حسابات جديدة مقفول مؤقتًا. لو عندك حساب سجّل دخول، ولو لأ جرّب تاني بعد شوية أو كلّم إدارة المنصة.";
  }
  if (msg.includes("weak_password") || (msg.includes("password") && (msg.includes("short") || msg.includes("at least") || msg.includes("weak")))) {
    return "كلمة السر قصيرة أو ضعيفة. اختار كلمة سر أقوى، ٨ حروف على الأقل، وجرّب تاني.";
  }
  if (msg.includes("rate limit") || msg.includes("too many requests") || msg.includes("over_request_rate_limit")) {
    return "محاولات كتير في وقت قصير. استنى شوية وجرّب تاني.";
  }
  if (msg.includes("different from the old password") || msg.includes("same_password")) {
    return "كلمة السر الجديدة لازم تكون مختلفة عن القديمة. اختار واحدة تانية وجرّب تاني.";
  }
  if (msg.includes("email not confirmed") || msg.includes("email_not_confirmed")) {
    return "الإيميل ده لسه مش مؤكد عندنا. كلّم إدارة المنصة من إيميلك الجامعي وهنساعدك تفعّل حسابك.";
  }
  if (msg.includes("fetch") || msg.includes("network") || msg.includes("failed to fetch")) {
    return "مش قادرين نوصل للخادم دلوقتي. اتأكد من النت وجرّب تاني.";
  }
  return "حصلت مشكلة وإحنا بننفذ طلبك. جرّب تاني، ولو اتكررت كلّم إدارة المنصة.";
}

