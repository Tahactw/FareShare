import Link from "next/link";

export default function Footer() {
  return (
    <footer className="mt-10 border-t border-slate-200 pt-5 pb-2 text-center">
      <p className="text-sm text-slate-500">
        فير شير — منصة مشاوير طلبة جامعة هليوبوليس.
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
        <Link href="/home" className="inline-flex min-h-[44px] items-center font-semibold text-slate-600 hover:text-[#FFB03A]">
          تصفح الرحلات
        </Link>
        <Link href="/safety" className="inline-flex min-h-[44px] items-center font-semibold text-slate-600 hover:text-[#FFB03A]">
          الأمان
        </Link>
        <Link href="/terms" className="inline-flex min-h-[44px] items-center font-semibold text-slate-600 hover:text-[#FFB03A]">
          شروط الاستخدام
        </Link>
        <Link href="/privacy" className="inline-flex min-h-[44px] items-center font-semibold text-slate-600 hover:text-[#FFB03A]">
          سياسة الخصوصية
        </Link>
      </div>
    </footer>
  );
}
