"use client";

import Link from "next/link";
import { Compass, Home, Plus, User, Wallet } from "lucide-react";
import { useUserRole } from "@/lib/useUserRole";

export default function BottomNav() {
  const { role } = useUserRole();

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
      className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[430px] border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      aria-label="التنقل الرئيسي"
    >
      <div className="grid grid-cols-4 px-1 pt-1">
        {items.map(({ href, label, Icon }) => (
          <Link
            key={href + label}
            href={href}
            className="tap flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold text-slate-600 transition hover:bg-sky-50 hover:text-sky-700"
          >
            <Icon className="h-5 w-5" strokeWidth={2} />
            <span>{label}</span>
          </Link>
        ))}
      </div>
    </nav>
  );
}
