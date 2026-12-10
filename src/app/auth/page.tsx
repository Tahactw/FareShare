"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { getAuth, isBackendConfigured } from "@/lib/backend";

function AuthForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<"signin" | "signup">(
    searchParams.get("mode") === "signup" ? "signup" : "signin",
  );
  const redirectTo = (() => {
    const r = searchParams.get("redirect");
    return r && r.startsWith("/") && !r.startsWith("//") ? r : null;
  })();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const configured = isBackendConfigured();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === "signup" && password !== confirmPassword) {
      setError("كلمة السر وتأكيدها مش زي بعض، راجعهم وحاول تاني.");
      return;
    }
    // Round 13: the @hu.edu.eg rule was only copy text — enforce it here so
    // a non-university email is rejected before it reaches the backend.
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail.endsWith("@hu.edu.eg")) {
      setError("الإيميل لازم ينتهي بـ @hu.edu.eg — سجّل بإيميلك الجامعي.");
      return;
    }
    const auth = getAuth();
    if (!auth) {
      localStorage.setItem("fareshare_preview", "1");
      router.push("/onboarding");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await auth.signUp.email({ email: cleanEmail, password, name });
        if (error) throw new Error(error.message ?? "signup failed");
        const userId = (data as { user?: { id?: string } } | null)?.user?.id;
        if (userId) localStorage.setItem("fareshare_user_id", userId);
        localStorage.setItem("fareshare_user_email", cleanEmail);
        router.push(redirectTo ?? "/onboarding");
      } else {
        const { data, error } = await auth.signIn.email({ email: cleanEmail, password });
        if (error) throw new Error(error.message ?? "signin failed");
        const userId = (data as { user?: { id?: string } } | null)?.user?.id;
        if (userId) localStorage.setItem("fareshare_user_id", userId);
        localStorage.setItem("fareshare_user_email", cleanEmail);
        router.push(redirectTo ?? "/home");
      }
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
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
    if (!cleanEmail.endsWith("@hu.edu.eg")) {
      setError("الإيميل لازم ينتهي بـ @hu.edu.eg — سجّل بإيميلك الجامعي.");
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
      // يُرسل أي طلب أصلًا؛ الـcatch يعرض إشعار إدارة المنصة بدلًا منها.
      if (!auth?.requestPasswordReset) {
        throw new Error("requestPasswordReset unavailable");
      }
      const { error } = await auth.requestPasswordReset({
        email: cleanEmail,
        redirectTo: "/auth?mode=signin",
      });
      if (error) throw new Error(error.message ?? "reset failed");
      setNotice(
        "لو الإيميل ده مسجل عندنا، هيوصلك رابط تغيير كلمة السر على إيميلك الجامعي. لو موصلش حاجة، كلّم إدارة المنصة.",
      );
    } catch {
      setNotice(
        "استعادة كلمة السر بتتم حاليًا عن طريق إدارة المنصة — كلّمنا من إيميلك الجامعي وهنساعدك ترجع حسابك.",
      );
    }
  }

  const inputCls =
    "w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[15px] outline-none focus:border-[#FFB03A] min-h-[48px]";
  const labelCls = "mb-1.5 block text-sm font-bold text-[#F2F6F7]";

  return (
    <main className="mx-auto w-full max-w-[430px] px-4 py-8">
      <h1 className="text-2xl font-bold text-[#F2F6F7]">أهلاً بيك في فير شير</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[#9BAEB3]">
        سجّل بإيميلك الجامعي (@hu.edu.eg) عشان توصل لشبكة طلبة هليوبوليس
        الموثّقة.
      </p>

      {!configured && (
        <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          وضع المعاينة: الخادم لسه بيتربط، تقدر تكمل وتشوف الواجهات.
        </div>
      )}

      <div className="mt-6 grid grid-cols-2 gap-2 rounded-2xl bg-gray-100 p-1">
        {(["signin", "signup"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => { setMode(m); setError(null); setNotice(null); }}
            className={`rounded-xl py-2.5 font-bold transition ${
              mode === m ? "bg-white text-[#FFB03A] shadow-sm" : "text-[#9BAEB3]"
            }`}
          >
            {m === "signin" ? "تسجيل الدخول" : "حساب جديد"}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        {mode === "signup" && (
          <div>
            <label htmlFor="auth-name" className={labelCls}>
              الاسم بالكامل
            </label>
            <input
              id="auth-name"
              className={inputCls}
              placeholder="مثال: أحمد محمد علي"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </div>
        )}
        <div>
          <label htmlFor="auth-email" className={labelCls}>
            الإيميل الجامعي
          </label>
          <input
            id="auth-email"
            className={inputCls}
            type="email"
            dir="ltr"
            placeholder="name@hu.edu.eg"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          <p className="mt-1.5 text-xs leading-5 text-[#9BAEB3]">
            لازم الإيميل ينتهي بـ @hu.edu.eg — ده إثبات إنك طالب في جامعة
            هليوبوليس، والحساب بيتراجع يدويًا بعد التسجيل.
          </p>
        </div>
        <div>
          <label htmlFor="auth-password" className={labelCls}>
            كلمة السر
          </label>
          <input
            id="auth-password"
            className={inputCls}
            type="password"
            dir="ltr"
            placeholder="٨ حروف على الأقل"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
          {mode === "signup" && (
            <p className="mt-1.5 text-xs leading-5 text-[#9BAEB3]">
              كلمة السر لازم تكون ٨ حروف على الأقل.
            </p>
          )}
          {mode === "signin" && (
            <button
              type="button"
              onClick={handleForgotPassword}
              className="mt-2 text-sm font-bold text-[#FFB03A]"
            >
              نسيت كلمة السر؟
            </button>
          )}
        </div>
        {mode === "signup" && (
          <div>
            <label htmlFor="auth-confirm" className={labelCls}>
              تأكيد كلمة السر
            </label>
            <input
              id="auth-confirm"
              className={inputCls}
              type="password"
              dir="ltr"
              placeholder="اكتب كلمة السر تاني"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
            />
          </div>
        )}
        {error && (
          <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-[#F87171]">
            {error}
          </p>
        )}
        {notice && (
          <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-[#16A34A]">
            {notice}
          </p>
        )}
        {mode === "signup" && (
          <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm leading-6 text-[#FFB03A]">
            بعد إنشاء الحساب هتقدر تدخل فورًا وتكمّل بياناتك. توثيق الطالب
            بيتراجع يدويًا من الإدارة، وهو اللي بيفعّل الحجز والمطابقة.
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-[#FF9605] py-3 font-bold text-[#171717] transition active:scale-[0.98] disabled:opacity-50 min-h-[48px]"
        >
          {busy ? "لحظة…" : mode === "signin" ? "دخول" : "اعمل حساب"}
        </button>
      </form>

      {mode === "signup" && (
        <p className="mt-6 text-center text-sm leading-6 text-[#9BAEB3]">
          بالتسجيل انت موافق على{" "}
        <Link href="/terms" className="font-bold text-[#FFB03A]">
          شروط الاستخدام
        </Link>{" "}
        و
          <Link href="/privacy" className="font-bold text-[#FFB03A]">
            سياسة الخصوصية
          </Link>
          .
        </p>
      )}
      <p className="mt-4 text-center text-sm">
        <Link href="/" className="font-bold text-[#FFB03A]">
          ارجع للرئيسية
        </Link>
      </p>
    </main>
  );
}

function friendlyAuthError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  const msg = raw.toLowerCase();
  if (msg.includes("apikey") || msg.includes("sigv4") || msg.includes("invalid_credential")) {
    return "حصلت مشكلة في اتصال التطبيق بالخادم. جرّب تاني بعد شوية، ولو اتكررت كلّم إدارة المنصة.";
  }
  if (msg.includes("invalid email or password") || msg.includes("invalid_email_or_password") || msg.includes("credentials")) {
    return "الإيميل أو كلمة السر مش صح. راجعهم وجرّب تاني.";
  }
  if (msg.includes("already exists") || msg.includes("user_already_exists") || msg.includes("already registered")) {
    return "الحساب ده موجود أصلًا بالإيميل ده. جرّب تسجيل الدخول بدل إنشاء حساب.";
  }
  if (msg.includes("password") && (msg.includes("short") || msg.includes("at least") || msg.includes("too weak"))) {
    return "كلمة السر قصيرة أو ضعيفة. اختار كلمة سر أطول وجرّب تاني.";
  }
  if (msg.includes("fetch") || msg.includes("network") || msg.includes("failed to fetch")) {
    return "مش قادرين نوصل للخادم دلوقتي. اتأكد من النت وجرّب تاني.";
  }
  return "حصلت مشكلة وإحنا بننفذ طلبك. جرّب تاني، ولو اتكررت كلّم إدارة المنصة.";
}

export default function AuthPage() {
  return (
    <Suspense fallback={null}>
      <AuthForm />
    </Suspense>
  );
}
