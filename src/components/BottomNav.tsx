"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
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
import { useEffect, useState } from "react";
import { useUserRole } from "@/lib/useUserRole";
import MainButton from "@/components/MainButton";
import { InstallMenuItem } from "@/components/InstallApp";
import { PushMenuItem } from "@/components/PushNotifications";
import { useDialogA11y } from "@/lib/useDialogA11y";
import { ThemeMenuItem } from "@/components/ThemeToggle";

export default function BottomNav() {
  const { role, profile, sessionHint } = useUserRole();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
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
  if ((role === "guest" || role === "loading") && !sessionHint) {
    return null;
  }
  // Focused funnels (Gemini polish 2026-12-15): no bottom nav during
  // auth or onboarding — linear flows, tabs break completion.
  if (pathname?.startsWith("/auth") || pathname?.startsWith("/onboarding")) {
    return null;
  }

  // Taha (2026-12-10): the bottom bar is THREE buttons only. The middle
  // one is the centre of attention — raised — and it is «الرئيسية», shown
  // as Taha's own Main Button design (the logo as a tactile push-button:
  // the face sinks into its charcoal lip when pressed). «القائمة» moved
  // to the side and still opens the main menu sheet; everything that
  // used to crowd the bar (رحلاتي, driver surfaces, create) lives there.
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
    { href: "/safety", label: "الأمان", Icon: ShieldAlert },
    { href: "/terms", label: "الشروط والأحكام", Icon: FileText },
    { href: "/privacy", label: "سياسة الخصوصية", Icon: Lock },
  ];

  const profileItem = { href: "/profile", label: "حسابي", Icon: User };

  const renderSideItem = ({ href, label, Icon }: typeof profileItem) => {
    const active =
      pathname === href || (href !== "/home" && pathname.startsWith(href));
    return (
      <Link
        key={href}
        href={href}
        aria-current={active ? "page" : undefined}
        className={`tap relative flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold transition-colors ${
          active ? "text-[#FFB03A]" : "text-[#9BAEB3]"
        }`}
      >
        {active ? (
          <motion.span
            layoutId="bottomNavPill"
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="absolute inset-0 rounded-xl bg-[rgba(255,150,5,0.16)]"
          />
        ) : null}
        <Icon className="relative h-5 w-5" strokeWidth={2} />
        <span className="relative">{label}</span>
      </Link>
    );
  };

  return (
    <>
      <nav
        className="z-50 mx-auto h-[calc(4rem+env(safe-area-inset-bottom))] w-full max-w-[430px] shrink-0 border-t border-[var(--fs-nav-border,var(--fs-border))] bg-[var(--fs-nav)] md:hidden"
        aria-label="التنقل الرئيسي"
      >
        <div className="relative grid h-16 grid-cols-3 px-1">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            className="tap relative flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold text-[#9BAEB3]"
          >
            <Menu className="relative h-5 w-5" strokeWidth={2} />
            <span className="relative">القائمة</span>
          </button>
          <Link
            href="/home"
            aria-label="الرئيسية"
            aria-current={pathname === "/home" ? "page" : undefined}
            className="fs-mainbtn tap relative block h-full"
          >
            <span className="absolute -top-[30px] left-1/2 block h-[88px] w-[88px] -translate-x-1/2">
              <motion.span
                whileTap={{ scale: 0.9 }}
                transition={{ type: "spring", stiffness: 480, damping: 17 }}
                className="block h-full w-full drop-shadow-[0_8px_16px_rgba(0,0,0,0.55)]"
              >
                <MainButton className="h-full w-full" />
              </motion.span>
            </span>
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-1 text-center text-[11px] font-bold text-[#9BAEB3]"
            >
              الرئيسية
            </span>
          </Link>
          {renderSideItem(profileItem)}
        </div>
      </nav>

      <AnimatePresence>
        {menuOpen ? (
          <div
            ref={menuDialogRef}
            data-dialog-root
            className="fixed inset-0 z-[70] md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="القائمة الرئيسية"
          >
            <motion.button
              type="button"
              tabIndex={-1}
              aria-label="اقفل القائمة"
              className="absolute inset-0 h-full w-full cursor-default bg-black/60"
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
                <p className="text-base font-black text-[#F2F6F7]">
                  القائمة الرئيسية
                </p>
                <button
                  type="button"
                  onClick={() => setMenuOpen(false)}
                  aria-label="اقفل القائمة"
                  className="tap flex h-9 w-9 items-center justify-center rounded-full bg-[var(--fs-surface-alt)] text-[#F2F6F7]"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-1">
                {menuItems.map(({ href, label, Icon }) => (
                  <Link
                    key={href + label}
                    href={href}
                    onClick={() => setMenuOpen(false)}
                    className="tap flex items-center gap-3 rounded-2xl px-3 py-2.5 transition hover:bg-[var(--fs-surface-alt)]"
                  >
                    <span className="fs-icon-tile !h-10 !w-10">
                      <Icon className="h-5 w-5" strokeWidth={2} />
                    </span>
                    <span className="text-[15px] font-bold text-[#F2F6F7]">
                      {label}
                    </span>
                  </Link>
                ))}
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
