"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Car,
  Compass,
  FileText,
  Lock,
  Menu,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  Wallet,
  X,
} from "lucide-react";
import { useUserRole } from "@/lib/useUserRole";
import { isNavActive } from "@/lib/nav-active";
import { InstallMenuItem } from "@/components/InstallApp";
import { PushMenuItem } from "@/components/PushNotifications";
import { ThemeMenuItem } from "@/components/ThemeToggle";
import { useDialogA11y } from "@/lib/useDialogA11y";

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
        // Sub-routes keep their section lit (mirrors BottomNav, shared
        // isNavActive: trailingSlash-safe, query hrefs stay unmarked).
        const active = isNavActive(pathname, href);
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
 * Signed-in menu button: 44px circle beside the theme toggle.
 * Taha 2026-12-20 (#1472 clarification): «خلي القائمة هنا مثلا او في
 * كل الاحوال فيه زرارين بيودوا للحساب فشيل واحد منهم» — this button
 * opens the menu sheet (القائمة moved here from the bottom bar), and
 * حسابي stays as a bottom tab, so the two no longer duplicate each
 * other. Taha 2026-12-21 (#1521): «وفوق بدل الاسم خليها ايكون انها
 * هتفتح قائمة» — the name-initial letter read as an avatar, not a
 * menu, so it is now a Lucide Menu icon (20px, stroke 2.25, Gemini
 * ruling; same circle/aria-label). Taha 2026-12-21 (#1530): «شيل
 * الاخضر الي حوالين الايكون» — the permanent green accent ring is
 * gone; the button now matches the bell/theme circles (quiet
 * fs-border + surface, Gemini flash-lite ruling), and keyboard
 * focus keeps the global orange :focus-visible outline.
 * Guests/unresolved sessions render nothing.
 */
export function HeaderAvatar() {
  const pathname = usePathname();
  const { role, profile, sessionHint } = useUserRole();
  const [menuOpen, setMenuOpen] = useState(false);
  const shellHidden =
    role === "loading" || role === "guest" || (sessionHint && !profile);
  // Gate the dialog hook on visibility: cross-tab sign-out / account
  // switch early-returns null below while menuOpen stayed true and
  // this component never unmounts, so useDialogA11y's cleanup
  // (restoreInert + keydown-trap removal) never ran — the whole app
  // stayed inert and the trap orphaned on the detached sheet.
  const menuDialogRef = useDialogA11y<HTMLDivElement>(
    menuOpen && !shellHidden,
    () => setMenuOpen(false),
  );

  // Close on navigation (render-phase reset, no effect setState).
  const [menuPathname, setMenuPathname] = useState(pathname);
  if (menuPathname !== pathname) {
    setMenuPathname(pathname);
    setMenuOpen(false);
  }

  // Close on identity change / shell hide (same render-phase
  // pattern): the previous account's menu must not reopen for the
  // next account, and menuOpen must not linger true behind the
  // early return even when the shell hides without an id change.
  const menuUserId = profile?.user_id ?? null;
  const [menuIdentity, setMenuIdentity] = useState(menuUserId);
  if (menuIdentity !== menuUserId) {
    setMenuIdentity(menuUserId);
    setMenuOpen(false);
  }
  if (shellHidden && menuOpen) setMenuOpen(false);

  if (shellHidden) return null;
  const isDriver = role === "driver_verified";
  const isAdmin = profile?.role_flags?.includes("admin") ?? false;

  const menuItems = [
    { href: "/profile", label: "حسابي", Icon: User },
    { href: "/home?browse=1", label: "دوّر على رحلة", Icon: Search },
    {
      href: isDriver ? "/commute/new?mode=drive" : "/commute/new",
      label: "إنشاء رحلة",
      Icon: Plus,
    },
    { href: "/trips/mine", label: "رحلاتي", Icon: Compass },
    ...(isDriver
      ? [
          { href: "/driver/subscription", label: "الاشتراك", Icon: Wallet },
          { href: "/driver/vehicles", label: "عربيتي", Icon: Car },
        ]
      : []),
    ...(role === "driver_pending"
      ? [{ href: "/driver/vehicles", label: "عربيتي", Icon: Car }]
      : []),
    ...(isAdmin
      ? [
          {
            href: "/admin/verifications",
            label: "مراجعة التوثيقات",
            Icon: ShieldCheck,
          },
        ]
      : []),
    { href: "/safety", label: "الأمان والمساعدة", Icon: ShieldAlert },
    { href: "/terms", label: "شروط الاستخدام", Icon: FileText },
    { href: "/privacy", label: "سياسة الخصوصية", Icon: Lock },
  ];

  return (
    <>
      <button
        type="button"
        onClick={() => setMenuOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? "avatar-menu-sheet" : undefined}
        aria-label={
          profile?.full_name?.trim()
            ? `افتح القائمة: ${profile.full_name.trim()}`
            : "افتح القائمة"
        }
        className="tap flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface)] text-[var(--fs-text)] transition hover:border-[var(--fs-brand)] active:scale-[0.985]"
      >
        <Menu className="h-5 w-5" strokeWidth={2.25} aria-hidden="true" />
      </button>

      <AnimatePresence>
        {menuOpen ? (
          <div
            ref={menuDialogRef}
            data-dialog-root
            className="fixed inset-0 z-[70]"
            id="avatar-menu-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="avatar-menu-heading"
          >
            <motion.button
              type="button"
              tabIndex={-1}
              aria-label="اقفل القائمة"
              className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMenuOpen(false)}
            />
            <motion.div
              initial={{ y: 72, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 72, opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 34 }}
              className="absolute inset-x-0 bottom-0 mx-auto max-h-[85dvh] w-full max-w-[430px] overflow-y-auto rounded-t-[28px] border-t border-[var(--fs-border)] bg-[var(--fs-surface)] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3 shadow-[var(--fs-shadow-elevated)]"
            >
              <div aria-hidden="true" className="mx-auto mb-3 h-1.5 w-11 rounded-full bg-[var(--fs-border)]" />
              <div className="mb-2 flex items-center justify-between">
                <h2 id="avatar-menu-heading" className="text-base font-black text-[var(--fs-text)]">
                  القائمة الرئيسية
                </h2>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="اقفل القائمة"
                  className="tap flex h-11 w-11 items-center justify-center rounded-full bg-[var(--fs-surface-alt)] text-[var(--fs-text)]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="space-y-1">
                {menuItems.map(({ href, label, Icon }) => {
                  const active = isNavActive(pathname, href);
                  return (
                    <Link
                      key={href + label}
                      href={href}
                      onClick={() => setMenuOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={`tap flex items-center gap-3 rounded-2xl px-3 py-2.5 transition hover:bg-[var(--fs-surface-alt)] ${
                        active ? "bg-[var(--fs-surface-alt)]" : ""
                      }`}
                    >
                      <span className="fs-icon-tile !h-10 !w-10">
                        <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                      </span>
                      <span className="text-[15px] font-bold text-[var(--fs-text)]">
                        {label}
                      </span>
                    </Link>
                  );
                })}
                <ThemeMenuItem />
                <PushMenuItem />
                <InstallMenuItem onNavigate={() => setMenuOpen(false)} />
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
