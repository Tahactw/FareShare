"use client";

import Link from "next/link";
import { useUserRole } from "@/lib/useUserRole";

const riderItems = [
  { href: "/home", label: "الرئيسية" },
  { href: "/trips/mine", label: "رحلاتي" },
  { href: "/profile", label: "حسابي" },
] as const;

const driverItems = [
  { href: "/home", label: "الرئيسية" },
  { href: "/trips/mine", label: "رحلاتي" },
  { href: "/driver/vehicles", label: "عربيتي" },
  { href: "/driver/earnings", label: "أرباحي" },
  { href: "/profile", label: "حسابي" },
] as const;

const driverPendingItems = [
  { href: "/home", label: "الرئيسية" },
  { href: "/trips/mine", label: "رحلاتي" },
  { href: "/driver/vehicles", label: "عربيتي" },
  { href: "/profile", label: "حسابي" },
] as const;

const guestItems = [
  { href: "/home", label: "تصفح الرحلات" },
  { href: "/auth?mode=signin", label: "تسجيل الدخول" },
  { href: "/auth?mode=signup", label: "إنشاء حساب" },
] as const;

/**
 * Role-aware header navigation (Gemini modification prompt, 2026-12-09):
 * «أرباحي» renders only for verified drivers, «عربيتي» renders for
 * verified drivers and for pending drivers (their application/doc statuses
 * live on /driver/vehicles), and a signed-in user never sees the guest
 * sign-in buttons.
 */
export default function HeaderNav() {
  const { role } = useUserRole();

  if (role === "loading") {
    return (
      <nav className="hidden items-center gap-1 md:flex" aria-label="التنقل الرئيسي" />
    );
  }

  const items =
    role === "guest"
      ? guestItems
      : role === "driver_verified"
        ? driverItems
        : role === "driver_pending"
          ? driverPendingItems
          : riderItems;

  return (
    <nav className="hidden items-center gap-1 md:flex" aria-label="التنقل الرئيسي">
      {items.map(({ href, label }) => (
        <Link
          key={href + label}
          href={href}
          className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-[#232F33] hover:text-[#FFB03A]"
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
