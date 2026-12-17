import Link from "next/link";

export default function Footer({
  current,
}: {
  current?: "home" | "safety" | "terms" | "privacy";
} = {}) {
  return (
    <footer className="mt-10 border-t border-[var(--fs-border)] pt-5 pb-2 text-center">
      <p className="text-sm text-[var(--fs-text-muted)]">
        فير شير — منصة مشاوير طلبة جامعة هليوبوليس.
      </p>
      <nav
        aria-label="روابط إضافية"
        className="mx-auto mt-2 flex max-w-md flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px]"
      >
        <Link href="/home" aria-current={current === "home" ? "page" : undefined} className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-[var(--fs-text-muted)] hover:text-[var(--fs-brand-text)]">
          تصفح الرحلات
        </Link>
        <Link href="/safety" aria-current={current === "safety" ? "page" : undefined} className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-[var(--fs-text-muted)] hover:text-[var(--fs-brand-text)]">
          الأمان والمساعدة
        </Link>
        <Link href="/terms" aria-current={current === "terms" ? "page" : undefined} className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-[var(--fs-text-muted)] hover:text-[var(--fs-brand-text)]">
          شروط الاستخدام
        </Link>
        <Link href="/privacy" aria-current={current === "privacy" ? "page" : undefined} className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-[var(--fs-text-muted)] hover:text-[var(--fs-brand-text)]">
          سياسة الخصوصية
        </Link>
      </nav>
    </footer>
  );
}
