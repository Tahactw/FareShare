"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/home", label: "تصفح الرحلات" },
  { href: "/safety", label: "الأمان والمساعدة" },
  { href: "/terms", label: "شروط الاستخدام" },
  { href: "/privacy", label: "سياسة الخصوصية" },
];

export default function Footer() {
  const pathname = usePathname();
  return (
    <footer className="mt-10 border-t border-[var(--fs-border)] pt-5 pb-2 text-center">
      <p className="text-sm text-[var(--fs-text-muted)]">
        فير شير — منصة مشاوير طلبة جامعة هليوبوليس.
      </p>
      <nav
        aria-label="روابط إضافية"
        className="mx-auto mt-2 flex max-w-md flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px]"
      >
        {links.map(({ href, label }) => (
          <Link
            key={href}
            href={href}
            aria-current={pathname === href ? "page" : undefined}
            className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-[var(--fs-text-muted)] hover:text-[var(--fs-brand-text)]"
          >
            {label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
