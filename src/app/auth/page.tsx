"use client";


import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { getAuth, isBackendConfigured } from "@/lib/backend";

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const configured = isBackendConfigured();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const auth = getAuth();
    if (!auth) {
      // Preview mode: simulate and continue to onboarding
      localStorage.setItem("fareshare_preview", "1");
      router.push("/onboarding");
      return;
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { error } = await auth.signUp.email({ email, password, name });
        if (error) throw new Error(error.message ?? "signup failed");
        setNotice("اتعمل الحساب. بص على إيميلك الجامعي عشان تفعّل الحساب وبعدين سجّل دخول.");
        setMode("signin");
      } else {
        const { data, error } = await auth.signIn.email({ email, password });
        if (error) throw new Error(error.message ?? "signin failed");
        const userId = (data as { user?: { id?: string } } | null)?.user?.id;
        if (userId) localStorage.setItem("fareshare_user_id", userId);
        router.push("/home");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "حصلت مشكلة، جرّب تاني");
    } finally {
      setBusy(false);
    }
  }

  const inputCls =
    "w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-[15px] outline-none focus:border-[#3B82F6] min-h-[48px]";

  return (
    <main className="mx-auto w-full max-w-[430px] px-4 py-8">
      <h1 className="text-2xl font-extrabold text-[#111827]">أهلاً بيك في فير شير 🚗</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-[#6B7280]">
        سجّل بإيميلك الجامعي (@hu.edu.eg) عشان توصل لشبكة طلبة هليوبوليس الموثّقة.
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
            onClick={() => setMode(m)}
            className={`rounded-xl py-2.5 font-bold transition ${
              mode === m ? "bg-white text-[#3B82F6] shadow-sm" : "text-[#6B7280]"
            }`}
          >
            {m === "signin" ? "تسجيل الدخول" : "حساب جديد"}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-3">
        {mode === "signup" && (
          <input className={inputCls} placeholder="الاسم بالكامل" value={name} onChange={(e) => setName(e.target.value)} required />
        )}
        <input className={inputCls} type="email" dir="ltr" placeholder="name@hu.edu.eg" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <input className={inputCls} type="password" dir="ltr" placeholder="كلمة السر" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} />
        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-[#DC2626]">{error}</p>}
        {notice && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-[#16A34A]">{notice}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-[#3B82F6] py-3 font-bold text-white transition active:scale-[0.98] disabled:opacity-50 min-h-[48px]"
        >
          {busy ? "لحظة…" : mode === "signin" ? "دخول" : "اعمل حساب"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm text-[#6B7280]">
        بالتسجيل انت موافق إنك طالب في جامعة هليوبوليس وبياناتك للتوثيق بس.{" "}
        <Link href="/" className="font-bold text-[#3B82F6]">ارجع للرئيسية</Link>
      </p>
    </main>
  );
}
