"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Car,
  Compass,
  Home,
  FileText,
  LayoutGrid,

  Lock,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useUserRole } from "@/lib/useUserRole";
import { InstallMenuItem } from "@/components/InstallApp";
import { PushMenuItem } from "@/components/PushNotifications";
import { useDialogA11y } from "@/lib/useDialogA11y";
import { ThemeMenuItem } from "@/components/ThemeToggle";

export default function BottomNav() {
  const { role, profile, sessionHint } = useUserRole();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const menuDialogRef = useDialogA11y<HTMLDivElement>(menuOpen, () =>
    setMenuOpen(false),
  );
  // Optimistic shell (Taha, 2026-12-10: «اول ما بخش الزراير مبتظهرش»):
  // waiting for the live session + profile roundtrips left signed-in
  // users staring at a missing bar. A stored user id is only a HINT that
  // a session probably exists — it renders the generic bar (no driver or
  // admin items) while the role resolves, and the bar disappears if the
  // live session turns out to be a guest. Identity/authorization still
  // come from the live session alone.
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Guests get NO app shell (Taha, 2026-12-10: «مفيش حساب مسجل يكون التطبيق
  // مختلف تمامًا»): the bottom navigation exists only inside the signed-in
  // app.
  // sessionHint comes from the shared role store alone: a local copy
  // desynced on same-tab sign-out (the storage event never fires in the
  // tab that changed localStorage), leaving the bar up for a guest.
  // Focused funnels (Gemini polish 2026-12-15): no bottom nav during
  // auth or onboarding — linear flows, tabs break completion.
  const shellHidden =
    ((role === "guest" || role === "loading") && !sessionHint) ||
    pathname?.startsWith("/auth") ||
    pathname?.startsWith("/onboarding");

  // The menu dialog is md:hidden and unmounts entirely when the shell
  // hides, but useDialogA11y only cleans up (inert background, keydown
  // trap) when `open` flips false. Opening the menu then crossing to
  // >=768px (tablet/foldable rotation, split-screen resize) or a
  // cross-tab sign-out flipping role to guest left menuOpen true with
  // no visible dialog and the whole page inert. Close the menu
  // whenever it cannot be seen. Effects stay above the early return
  // so hook order never changes.
  useEffect(() => {
    if (shellHidden && menuOpen) setMenuOpen(false);
  }, [shellHidden, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const media = window.matchMedia("(min-width: 768px)");
    if (media.matches) {
      setMenuOpen(false);
      return;
    }
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) setMenuOpen(false);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [menuOpen]);

  if (shellHidden) {
    return null;
  }

  // Bottom nav redesign (Gemini ruling + Taha mockup approval
  // 2026-12-20, issue #1441): five RTL items — الرئيسية | رحلاتي |
  // raised orange «إنشاء رحلة» (+) centre | القائمة (grid icon, opens
  // the menu sheet) | حسابي. The old FareShare-logo medallion tab is
  // gone; اشتراك/عربيتي/أمان/أدمن stay reachable via «القائمة».
  // BAR NEVER JUMPS (Taha, 2026-12-10: «البار الي تحت بيتنطط», labels
  // clipped under the system nav): the bar is NOT position:fixed any
  // more. The app shell is a 100svh flex column and <main> scrolls
  // internally, so the bar sits in normal flow at the bottom — browser
  // chrome collapsing during scroll cannot move or clip it. Height stays
  // hard-fixed (4rem + safe area) and the raised centre button is
  // absolutely positioned so nothing inside can resize the bar.
  const isDriver = role === "driver_verified";
  const isAdmin = profile?.role_flags?.includes("admin") ?? false;

  const menuItems = [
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
    // Pending drivers get «عربيتي» too (their application/doc statuses
    // live there) — mirrors HeaderNav's driverPendingItems; «الاشتراك»
    // stays verified-only.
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

  const profileItem = { href: "/profile", label: "حسابي", Icon: User };

  const renderSideItem = ({ href, label, Icon }: typeof profileItem) => {
    const active =
      pathname === href ||
      (href !== "/home" && pathname?.startsWith(`${href}/`));
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={`tap relative flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold transition-colors ${
          active ? "text-[var(--fs-brand-text)]" : "text-[var(--fs-text-subtle)]"
        }`}
      >
        {active ? (
          <motion.span
            layoutId="bottomNavPill"
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: "spring", stiffness: 420, damping: 34 }
            }
            className="absolute inset-x-0.5 inset-y-0 rounded-2xl bg-[color-mix(in_srgb,var(--fs-brand)_16%,transparent)]"
          />
        ) : null}
        <Icon
          className="relative h-6 w-6"
          strokeWidth={2}
          fill={active ? "currentColor" : "none"}
          aria-hidden="true"
        />
        <span className="relative whitespace-nowrap leading-none">{label}</span>
      </Link>
    );
  };

  return (
    <>
      <nav
        className="z-50 mx-auto h-[calc(4rem+env(safe-area-inset-bottom))] w-full max-w-[430px] shrink-0 border-t border-[var(--fs-nav-border,var(--fs-border))] bg-[color-mix(in_srgb,var(--fs-nav)_88%,transparent)] backdrop-blur-xl md:hidden"
        aria-label="التنقل الرئيسي السفلي"
      >
        <div className="relative grid h-16 grid-cols-5 px-1">
          {renderSideItem({ href: "/home", label: "الرئيسية", Icon: Home })}
          {renderSideItem({ href: "/trips/mine", label: "رحلاتي", Icon: Compass })}
          <Link
            href={isDriver ? "/commute/new?mode=drive" : "/commute/new"}
            aria-label="إنشاء رحلة"
            className="tap relative flex flex-col items-center justify-start text-[11px] font-black text-[var(--fs-brand-text)]"
          >
            <motion.span
              whileTap={reduceMotion ? undefined : { scale: 0.92 }}
              className="flex h-[52px] w-[52px] -translate-y-3.5 items-center justify-center rounded-full border-4 border-[var(--fs-nav)] bg-[image:var(--fs-brand-grad)] shadow-[var(--fs-brand-shadow)]"
            >
              <Plus
                className="h-7 w-7 text-[var(--fs-ink)]"
                strokeWidth={3}
                aria-hidden="true"
              />
            </motion.span>
            <span className="-mt-2.5 whitespace-nowrap leading-none">
              إنشاء رحلة
            </span>
          </Link>
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? "bottom-menu-sheet" : undefined}
            aria-label="افتح القائمة الرئيسية"
            className="tap relative flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold text-[var(--fs-text-subtle)]"
          >
            <LayoutGrid
              className="relative h-6 w-6"
              strokeWidth={2}
              aria-hidden="true"
            />
            <span className="relative whitespace-nowrap leading-none">القائمة</span>
          </button>
          {renderSideItem(profileItem)}
        </div>
      </nav>

      <AnimatePresence>
        {menuOpen ? (
          <div
            ref={menuDialogRef}
            data-dialog-root
            className="fixed inset-0 z-[70] md:hidden"
            id="bottom-menu-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="bottom-menu-heading"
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
                <h2 id="bottom-menu-heading" className="text-base font-black text-[var(--fs-text)]">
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
                  // Menu-only destinations (/safety, /terms, /privacy,
                  // driver pages) had no current-page marker at all.
                  // Query hrefs (/home?browse=1, ?mode=drive) stay
                  // unmarked: pathname alone cannot prove that mode.
                  const hrefPath = href.split("?")[0];
                  const active =
                    !href.includes("?") &&
                    (pathname === hrefPath ||
                      pathname?.startsWith(`${hrefPath}/`));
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
                        <Icon
                          className="h-5 w-5"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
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
