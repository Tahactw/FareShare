import Link from "next/link";

export default function Footer() {
  return (
    <footer className="mt-10 border-t border-slate-200 pt-5 pb-2 text-center">
      <p className="text-sm text-slate-500">
        فير شير — منصة مشاوير طلبة جامعة هليوبوليس.
      </p>
      <nav
        aria-label="روابط إضافية"
        className="mx-auto mt-2 flex max-w-md flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[13px]"
      >
        <Link href="/home" className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-slate-600 hover:text-[#FFB03A]">
          تصفح الرحلات
        </Link>
        <Link href="/safety" className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-slate-600 hover:text-[#FFB03A]">
          الأمان والمساعدة
        </Link>
        <Link href="/terms" className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-slate-600 hover:text-[#FFB03A]">
          شروط الاستخدام
        </Link>
        <Link href="/privacy" className="inline-flex min-h-[44px] items-center justify-center whitespace-nowrap px-1 py-2.5 font-semibold text-slate-600 hover:text-[#FFB03A]">
          سياسة الخصوصية
        </Link>
      </nav>
    </footer>
  );
}
