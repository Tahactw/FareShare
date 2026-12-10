"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { Compass, Home, Plus, User, Wallet } from "lucide-react";
import { useUserRole } from "@/lib/useUserRole";

export default function BottomNav() {
  const { role } = useUserRole();
  const pathname = usePathname();

  // Guests get NO app shell (Taha, 2026-12-10: «مفيش حساب مسجل يكون التطبيق
  // مختلف تمامًا»): the bottom navigation exists only inside the signed-in
  // app. While the role resolves we render nothing rather than flashing a
  // default tab set.
  if (role === "guest" || role === "loading") {
    return null;
  }

  // Driver-only items appear solely for verified drivers. While the role is
  // still loading we render the rider set, so driver surfaces never flash
  // in front of a regular student.
  const items =
    role === "driver_verified"
      ? [
          { href: "/home", label: "الرئيسية", Icon: Home },
          { href: "/trips/mine", label: "رحلاتي", Icon: Compass },
          { href: "/driver/earnings", label: "أرباحي", Icon: Wallet },
          { href: "/profile", label: "حسابي", Icon: User },
        ]
      : [
          { href: "/home", label: "الرئيسية", Icon: Home },
          { href: "/trips/mine", label: "رحلاتي", Icon: Compass },
          { href: "/commute/new", label: "مشوار جديد", Icon: Plus },
          { href: "/profile", label: "حسابي", Icon: User },
        ];

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[430px] border-t border-[var(--fs-border)] bg-[#161E21]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      aria-label="التنقل الرئيسي"
    >
      <div className="grid grid-cols-4 px-1 pt-1">
        {items.map(({ href, label, Icon }) => {
          const active =
            pathname === href || (href !== "/home" && pathname.startsWith(href));
          if (href === "/commute/new") {
            return (
              <Link
                key={href + label}
                href={href}
                aria-current={active ? "page" : undefined}
                className="tap relative flex flex-col items-center justify-center gap-1 px-1 py-1.5 text-[11px] font-bold text-[#171717]"
              >
                <motion.span
                  whileTap={{ scale: 0.88 }}
                  transition={{ type: "spring", stiffness: 500, damping: 22 }}
                  className="-mt-6 flex h-12 w-12 items-center justify-center rounded-full text-[#171717] shadow-lg shadow-[#FF9605]/40 ring-4 ring-[#161E21]"
                  style={{ background: "var(--fs-brand-grad)" }}
                >
                  <Plus className="h-6 w-6" strokeWidth={2.4} />
                </motion.span>
                <span>{label}</span>
              </Link>
            );
          }
          return (
            <Link
              key={href + label}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`tap relative flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold transition-colors ${
                active ? "text-[#171717]" : "text-slate-600"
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
        })}
      </div>
    </nav>
  );
}
