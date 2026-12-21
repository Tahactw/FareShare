"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  BadgeCheck,
  Car,
  ChevronLeft,
  CreditCard,
  FileText,
  Lock,
  LogOut,
  Menu,
  Shield,
  ShieldCheck,
  X,
} from "lucide-react";
import { useUserRole } from "@/lib/useUserRole";
import { isNavActive } from "@/lib/nav-active";
import { nameInitial } from "@/lib/display-name";
import { signOutThisDevice } from "@/lib/sign-out";
import BrandMark from "@/components/BrandMark";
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
  const [loggingOut, setLoggingOut] = useState(false);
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

  // Taha-approved Gemini drawer (#1543): profile card, driver
  // section, safety/legal, theme, sign-out. Search/create/trips
  // left the drawer (home cards + bottom tabs own them); push and
  // install stay reachable here and in حسابي; admins keep the
  // verifications link (only in-app route on mobile).
  const studentVerified = profile?.student_status === "verified";
  const female = profile?.gender === "female";
  const profileLine = studentVerified
    ? `${female ? "طالبة موثّقة" : "طالب موثّق"} • جامعة هليوبوليس`
    : profile?.student_status === "pending_review"
      ? "حسابك قيد المراجعة • جامعة هليوبوليس"
      : "جامعة هليوبوليس";
  const driverLabel =
    role === "driver_verified" || role === "driver_pending"
      ? "عربيتي"
      : "سجّل عربيتك";

  const rowClass =
    "tap flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-start transition hover:bg-[var(--fs-surface-alt)]";
  const rowLabel =
    "flex items-center gap-3 text-[14px] font-bold text-[var(--fs-text)]";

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

      {/* Portal to body (#1552, Taha 2026-12-21 «صلح المشكلة دي»):
          the menu button lives in the header (z-40 stacking
          context), so the fixed drawer painted UNDER the bottom
          nav (z-50) — the nav cut the drawer's content and
          «تسجيل الخروج» sat below it. Same fix as the notifications
          sheet. zIndex is inline too: a page left open across a
          deploy keeps the old CSS chunk, where a new arbitrary
          arbitrary z class does not exist. */}
      {typeof document !== "undefined"
        ? createPortal(
            <AnimatePresence>
        {menuOpen ? (
          <div
            ref={menuDialogRef}
            data-dialog-root
            style={{ zIndex: 70 }}
            className="fixed inset-0"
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
            <motion.aside
              initial={{ x: "100%", opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "100%", opacity: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 36 }}
              className="absolute inset-y-0 start-0 flex h-full w-[84%] max-w-[320px] flex-col border-e border-[var(--fs-border)] bg-[var(--fs-surface)] shadow-[var(--fs-shadow-elevated)]"
            >
              <div className="flex-1 space-y-5 overflow-y-auto p-4 pt-[max(1rem,env(safe-area-inset-top))]">
                <div className="flex items-center justify-between">
                  <h2 id="avatar-menu-heading" className="sr-only">
                    القائمة الرئيسية
                  </h2>
                  <span className="inline-flex items-center gap-2" aria-hidden="true">
                    <BrandMark className="h-7 w-7 shrink-0" />
                    <span dir="ltr" className="text-[16px] font-black tracking-tight text-[var(--fs-text)]">
                      Fare<span className="text-[var(--fs-brand-text)]">Share</span>
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setMenuOpen(false)}
                    aria-label="اقفل القائمة"
                    className="tap flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--fs-surface-alt)] text-[var(--fs-text)]"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                </div>

                <Link
                  href="/profile"
                  onClick={() => setMenuOpen(false)}
                  aria-current={isNavActive(pathname, "/profile") ? "page" : undefined}
                  className="tap flex w-full items-center justify-between gap-2.5 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3 text-start"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fs-brand)] text-[16px] font-black text-[var(--fs-on-brand)]"
                    >
                      {nameInitial(profile?.full_name, "ط")}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1">
                        <span className="truncate text-[15px] font-black text-[var(--fs-text)]">
                          {profile?.full_name?.trim() || "حسابي"}
                        </span>
                        {studentVerified ? (
                          <BadgeCheck
                            className="h-4 w-4 shrink-0 text-[var(--fs-success-text)]"
                            aria-label="حساب موثّق"
                          />
                        ) : null}
                      </span>
                      <span className="block truncate text-[12px] font-semibold text-[var(--fs-text-muted)]">
                        {profileLine}
                      </span>
                    </span>
                  </span>
                  <ChevronLeft className="h-4 w-4 shrink-0 text-[var(--fs-text-subtle)]" aria-hidden="true" />
                </Link>

                <div className="space-y-1">
                  <p className="px-2 text-[11px] font-black text-[var(--fs-text-subtle)]">
                    السائق
                  </p>
                  <Link
                    href="/driver/vehicles"
                    onClick={() => setMenuOpen(false)}
                    aria-current={isNavActive(pathname, "/driver/vehicles") ? "page" : undefined}
                    className={rowClass}
                  >
                    <span className={rowLabel}>
                      <Car className="h-[18px] w-[18px] text-[var(--fs-brand-text)]" aria-hidden="true" />
                      {driverLabel}
                    </span>
                    <span className="rounded-full bg-[var(--fs-orange-soft)] px-2 py-0.5 text-[10px] font-black text-[var(--fs-brand-text)]">
                      ٠٪ عمولة
                    </span>
                  </Link>
                  <Link
                    href="/driver/subscription"
                    onClick={() => setMenuOpen(false)}
                    aria-current={isNavActive(pathname, "/driver/subscription") ? "page" : undefined}
                    className={rowClass}
                  >
                    <span className={rowLabel}>
                      <CreditCard className="h-[18px] w-[18px] text-[var(--fs-text-muted)]" aria-hidden="true" />
                      اشتراك السائق
                    </span>
                    <span className="text-[12px] font-black text-[var(--fs-text-muted)]">
                      ٢٠٠ ج/شهر
                    </span>
                  </Link>
                </div>

                <div className="space-y-1 border-t border-[var(--fs-border)] pt-3">
                  <p className="px-2 text-[11px] font-black text-[var(--fs-text-subtle)]">
                    المساعدة والأمان
                  </p>
                  <Link
                    href="/safety"
                    onClick={() => setMenuOpen(false)}
                    aria-current={isNavActive(pathname, "/safety") ? "page" : undefined}
                    className={`${rowClass} bg-[var(--fs-danger-alert-bg-strong)]`}
                  >
                    <span className="flex items-center gap-3 text-[14px] font-black text-[var(--fs-danger)]">
                      <Shield className="h-[18px] w-[18px]" aria-hidden="true" />
                      الأمان والطوارئ
                    </span>
                    <span className="text-[11px] font-black text-[var(--fs-danger)]">
                      ١٢٢ / ١٢٣
                    </span>
                  </Link>
                  {isAdmin ? (
                    <Link
                      href="/admin/verifications"
                      onClick={() => setMenuOpen(false)}
                      aria-current={isNavActive(pathname, "/admin/verifications") ? "page" : undefined}
                      className={rowClass}
                    >
                      <span className={rowLabel}>
                        <ShieldCheck className="h-[18px] w-[18px] text-[var(--fs-text-muted)]" aria-hidden="true" />
                        مراجعة التوثيقات
                      </span>
                    </Link>
                  ) : null}
                  <Link
                    href="/privacy"
                    onClick={() => setMenuOpen(false)}
                    aria-current={isNavActive(pathname, "/privacy") ? "page" : undefined}
                    className={rowClass}
                  >
                    <span className="flex items-center gap-3 text-[14px] font-semibold text-[var(--fs-text-muted)]">
                      <Lock className="h-[17px] w-[17px]" aria-hidden="true" />
                      سياسة الخصوصية
                    </span>
                  </Link>
                  <Link
                    href="/terms"
                    onClick={() => setMenuOpen(false)}
                    aria-current={isNavActive(pathname, "/terms") ? "page" : undefined}
                    className={rowClass}
                  >
                    <span className="flex items-center gap-3 text-[14px] font-semibold text-[var(--fs-text-muted)]">
                      <FileText className="h-[17px] w-[17px]" aria-hidden="true" />
                      شروط الاستخدام
                    </span>
                  </Link>
                  <PushMenuItem />
                  <InstallMenuItem onNavigate={() => setMenuOpen(false)} />
                </div>
              </div>

              <div className="space-y-2 border-t border-[var(--fs-border)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <ThemeMenuItem />
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={() => {
                    if (loggingOut) return;
                    setLoggingOut(true);
                    void signOutThisDevice();
                  }}
                  className="tap flex min-h-[48px] w-full items-center gap-2.5 rounded-xl px-3.5 py-2 text-[14px] font-black text-[var(--fs-danger)] transition hover:bg-[var(--fs-danger-alert-bg-strong)] disabled:opacity-60"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  {loggingOut ? "بنخرجك…" : "تسجيل الخروج"}
                </button>
              </div>
            </motion.aside>
          </div>
        ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </>
  );
}
