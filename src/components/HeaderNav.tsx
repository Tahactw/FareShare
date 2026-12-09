"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getAuth, isBackendConfigured } from "@/lib/backend";

const userItems = [
  { href: "/home", label: "الرئيسية" },
  { href: "/trips/mine", label: "رحلاتي" },
  { href: "/driver/earnings", label: "أرباحي" },
  { href: "/profile", label: "حسابي" },
] as const;

const guestItems = [
  { href: "/home", label: "تصفح الرحلات" },
  { href: "/auth?mode=signin", label: "تسجيل الدخول" },
  { href: "/auth?mode=signup", label: "إنشاء حساب" },
] as const;

export default function HeaderNav() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    async function check() {
      if (!isBackendConfigured()) {
        if (active) setSignedIn(false);
        return;
      }
      try {
        const auth = getAuth();
        const { data } = (await auth?.getSession()) ?? { data: null };
        const hasSession = Boolean(
          (data as { session?: unknown } | null)?.session,
        );
        const hasStoredUser = Boolean(
          window.localStorage.getItem("fareshare_user_id"),
        );
        if (active) setSignedIn(hasSession || hasStoredUser);
      } catch {
        if (active) setSignedIn(false);
      }
    }
    void check();
    return () => {
      active = false;
    };
  }, []);

  const items = signedIn ? userItems : guestItems;

  return (
    <nav className="hidden items-center gap-1 md:flex" aria-label="التنقل الرئيسي">
      {items.map(({ href, label }) => (
        <Link
          key={href + label}
          href={href}
          className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-sky-50 hover:text-sky-700"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
