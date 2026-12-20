"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUserRole } from "@/lib/useUserRole";
import { nameInitial } from "@/lib/display-name";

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
      <nav
        className="hidden items-center gap-1 md:flex"
        aria-label="التنقل الرئيسي (بيتحمّل)"
        aria-busy="true"
      />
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
      {items.map(({ href, label }) => {
        // Sub-routes keep their section lit (mirrors BottomNav): exact
        // match only left /profile/… and /driver/… pages with no current
        // item. Query hrefs (guest /auth?mode=…) never equal pathname, so
        // they stay unmarked rather than marking both auth modes current.
        const hrefPath = href.split("?")[0];
        const active =
          !href.includes("?") &&
          (pathname === hrefPath ||
            (hrefPath !== "/home" && pathname?.startsWith(`${hrefPath}/`)));
        return (
          <Link
            key={href + label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-[44px] items-center rounded-full px-3.5 py-2 text-sm font-extrabold transition hover:bg-[var(--fs-orange-soft)] hover:text-[var(--fs-brand-text)] ${
              active
                ? "bg-[var(--fs-orange-soft)] text-[var(--fs-brand-text)]"
                : "text-[var(--fs-text-muted)]"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Signed-in avatar chip (Gemini Hydrogen round 1/2): 44px initial-letter
 * circle beside the theme toggle, opening the account page. Guests
 * and unresolved sessions render nothing.
 */
export function HeaderAvatar() {
  const pathname = usePathname();
  const { role, profile, sessionHint } = useUserRole();
  if (role === "loading" || role === "guest" || sessionHint && !profile) return null;
  const initial = nameInitial(profile?.full_name, "؟");
  return (
    <Link
      href="/profile"
      aria-current={pathname === "/profile" ? "page" : undefined}
      aria-label={
        profile?.full_name?.trim()
          ? `حسابي: ${profile.full_name.trim()}`
          : "حسابي"
      }
      className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[15px] font-bold text-[var(--fs-text)] ring-2 ring-[var(--fs-accent-text)] transition active:scale-[0.985]"
    >
      {initial}
    </Link>
  );
}
