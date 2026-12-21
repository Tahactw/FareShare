"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { Compass, Home, User } from "lucide-react";
import { useUserRole } from "@/lib/useUserRole";
import { isNavActive } from "@/lib/nav-active";

export default function BottomNav() {
  const { role, sessionHint } = useUserRole();
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();

  // Guests get NO app shell (Taha, 2026-12-10): the bottom navigation
  // exists only inside the signed-in app. sessionHint renders the bar
  // optimistically while the role resolves. No bottom nav during auth
  // or onboarding — linear flows, tabs break completion.
  const shellHidden =
    ((role === "guest" || role === "loading") && !sessionHint) ||
    pathname?.startsWith("/auth") ||
    pathname?.startsWith("/onboarding");

  if (shellHidden) {
    return null;
  }

  // Bottom nav v3 (Taha 2026-12-20, issue #1472): ONLY three tabs.
  // Taha 2026-12-21 (#1530): «خلي الرئيسية في النص» — order right to
  // left رحلاتي | الرئيسية | حسابي (Gemini flash-lite ruling; home
  // stays identical to the other tabs, indicator only). Menu and
  // create left the bar
  // (create/search already live as big cards on home; menu links live
  // in the account page — driver/admin/safety/terms/privacy/theme
  // were already there, push + install moved there per Gemini ruling).
  // Selected tab gets a clear indicator: brand capsule line above the
  // tab + brand colour + filled icon (Gemini ruling; capsule
  // strengthened to 32x4px with a soft brand glow 2026-12-21 after
  // Taha found no indicator on /home — the real cause was active
  // matching vs trailingSlash, see lib/nav-active).
  // BAR NEVER JUMPS: in normal flow at the bottom of the 100dvh shell,
  // hard-fixed height (4rem + safe area). #1576: touch-none so a
  // finger-scroll starting ON the bar cannot scroll the page / toggle
  // browser chrome and hide the bar (taps still work); the shell is
  // fixed inset-0 and only #app-scroll scrolls between header and bar.
  const items = [
    { href: "/trips/mine", label: "رحلاتي", Icon: Compass },
    { href: "/home", label: "الرئيسية", Icon: Home },
    { href: "/profile", label: "حسابي", Icon: User },
  ];

  return (
    <nav
      className="z-50 mx-auto h-[calc(4rem+env(safe-area-inset-bottom))] w-full max-w-[430px] shrink-0 touch-none select-none border-t border-[var(--fs-nav-border,var(--fs-border))] bg-[color-mix(in_srgb,var(--fs-nav)_88%,transparent)] backdrop-blur-xl md:hidden"
      aria-label="التنقل الرئيسي السفلي"
    >
      <div className="relative grid h-16 grid-cols-3 px-2">
        {items.map(({ href, label, Icon }) => {
          const active = isNavActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`tap relative flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold transition-colors ${
                active
                  ? "text-[var(--fs-brand-text)]"
                  : "text-[var(--fs-text-subtle)]"
              }`}
            >
              {active ? (
                <motion.span
                  layoutId="bottomNavIndicator"
                  transition={
                    reduceMotion
                      ? { duration: 0 }
                      : { type: "spring", stiffness: 420, damping: 34 }
                  }
                  className="absolute top-1 h-1 w-8 rounded-full bg-[var(--fs-brand)] shadow-[0_0_8px_color-mix(in_srgb,var(--fs-brand)_45%,transparent)]"
                  aria-hidden="true"
                />
              ) : null}
              <Icon
                className="relative h-6 w-6"
                strokeWidth={2}
                fill={active ? "currentColor" : "none"}
                aria-hidden="true"
              />
              <span className="relative whitespace-nowrap leading-none">
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
