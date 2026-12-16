"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
  { href: "/driver/subscription", label: "الاشتراك" },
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
 * «الاشتراك» renders only for verified drivers, «عربيتي» renders for
 * verified drivers and for pending drivers (their application/doc statuses
 * live on /driver/vehicles), and a signed-in user never sees the guest
 * sign-in buttons. Admins (profile.role_flags includes "admin") also get
 * «مراجعة التوثيقات» — the only in-app link to /admin/verifications on
 * desktop, since BottomNav is mobile-only (md:hidden).
 */
export default function HeaderNav() {
  const { role, profile, sessionHint } = useUserRole();
  const pathname = usePathname();

  // Same class as the BottomNav missing-bar bug (2026-12-11): while a
  // session hint exists but the role has not resolved, never flash the
  // guest sign-in buttons at a signed-in user.
  if (role === "loading" || (role === "guest" && sessionHint)) {
    return (
      <nav className="hidden items-center gap-1 md:flex" aria-label="التنقل الرئيسي" />
    );
  }

  const baseItems =
    role === "guest"
      ? guestItems
      : role === "driver_verified"
        ? driverItems
        : role === "driver_pending"
          ? driverPendingItems
          : riderItems;

  // Admins get the verifications queue link on desktop too: BottomNav
  // (the only other link to /admin/verifications) is mobile-only
  // (md:hidden), and /profile shows just an «أدمن» badge. The admin
  // page re-checks role_flags live and fail-closes to "denied", so a
  // stale cached flag can only ever show a link, never data.
  const isAdmin = profile?.role_flags?.includes("admin") ?? false;
  const items = isAdmin
    ? [...baseItems, { href: "/admin/verifications", label: "مراجعة التوثيقات" }]
    : baseItems;

  return (
    <nav className="hidden items-center gap-1 md:flex" aria-label="التنقل الرئيسي">
      {items.map(({ href, label }) => (
        <Link
          key={href + label}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className={`flex min-h-[44px] items-center rounded-full px-3.5 py-2 text-sm font-extrabold transition hover:bg-[var(--fs-orange-soft)] hover:text-[#FFB03A] ${
            pathname === href
              ? "bg-[var(--fs-orange-soft)] text-[#FFB03A]"
              : "text-slate-600"
          }`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * Signed-in avatar chip (Gemini Hydrogen round 1/2): 38px initial-letter
 * circle beside the theme toggle, opening the account page. Guests
 * and unresolved sessions render nothing.
 */
export function HeaderAvatar() {
  const { role, profile, sessionHint } = useUserRole();
  if (role === "loading" || role === "guest" || sessionHint && !profile) return null;
  const initial = profile?.full_name?.trim().charAt(0) || "؟";
  return (
    <Link
      href="/profile"
      aria-label="حسابي"
      className="tap flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border border-[rgba(255,150,5,0.4)] bg-[rgba(255,150,5,0.14)] text-[15px] font-bold text-[#FF9605] transition active:scale-[0.97]"
    >
      {initial}
    </Link>
  );
}
