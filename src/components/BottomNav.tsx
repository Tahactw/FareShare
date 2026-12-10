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

export default function BottomNav() {
  const { role, profile } = useUserRole();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Guests get NO app shell (Taha, 2026-12-10: «مفيش حساب مسجل يكون التطبيق
  // مختلف تمامًا»): the bottom navigation exists only inside the signed-in
  // app. While the role resolves we render nothing rather than flashing a
  // default tab set.
  if (role === "guest" || role === "loading") {
    return null;
  }

  // Taha (2026-12-10): the bottom bar is THREE buttons only. The middle
  // one is the centre of attention — raised and coloured — and it is
  // «الرئيسية», shown as OUR LOGO (not the word, not an icon) with a
  // professional spring press animation. «القائمة» moved to the side and
  // still opens the main menu sheet; everything that used to crowd the
  // bar (رحلاتي, driver surfaces, create) lives in that menu.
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
          { href: "/driver/earnings", label: "أرباحي", Icon: Wallet },
          { href: "/driver/vehicles", label: "عربياتي", Icon: Car },
        ]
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
        className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[430px] border-t border-[var(--fs-border)] bg-[#161E21]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        aria-label="التنقل الرئيسي"
      >
        <div className="grid grid-cols-3 px-1 pt-1">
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
            className="tap relative flex items-start justify-center px-1"
          >
            <motion.span
              whileTap={{ scale: 0.84, rotate: -4 }}
              whileHover={{ scale: 1.06 }}
              transition={{ type: "spring", stiffness: 480, damping: 17 }}
              className={`-mt-7 block h-14 w-14 overflow-hidden rounded-full bg-white shadow-lg ring-4 ring-[#161E21] ${
                pathname === "/home"
                  ? "shadow-[#FF9605]/60"
                  : "shadow-[#FF9605]/30"
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/icons/logo.svg"
                alt=""
                className="h-full w-full object-cover"
              />
            </motion.span>
          </Link>
          {renderSideItem(profileItem)}
        </div>
      </nav>

      <AnimatePresence>
        {menuOpen ? (
          <div
            className="fixed inset-0 z-[70] md:hidden"
            role="dialog"
            aria-modal="true"
            aria-label="القائمة الرئيسية"
          >
            <motion.button
              type="button"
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
              className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-[24px] border-t border-[var(--fs-border)] bg-[#1A2326] px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-4"
            >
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
                    className="tap flex items-center gap-3 rounded-2xl px-3 py-2.5 transition hover:bg-[var(--fs-surface-alt)]"
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-surface-alt)] text-[#FFB03A]">
                      <Icon className="h-5 w-5" strokeWidth={2} />
                    </span>
                    <span className="text-[15px] font-bold text-[#F2F6F7]">
                      {label}
                    </span>
                  </Link>
                ))}
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
