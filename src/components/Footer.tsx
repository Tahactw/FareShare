import Link from "next/link";

export default function Footer() {
  return (
    <footer className="mt-10 border-t border-slate-200 pt-5 pb-2 text-center">
      <p className="text-sm text-slate-500">
        فير شير — منصة مشاوير طلبة جامعة هليوبوليس.
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
        <Link href="/home" className="font-semibold text-slate-600 hover:text-[#2563EB]">
          تصفح الرحلات
        </Link>
        <Link href="/safety" className="font-semibold text-slate-600 hover:text-[#2563EB]">
          الأمان
        </Link>
        <Link href="/terms" className="font-semibold text-slate-600 hover:text-[#2563EB]">
          شروط الاستخدام
        </Link>
        <Link href="/privacy" className="font-semibold text-slate-600 hover:text-[#2563EB]">
          سياسة الخصوصية
        </Link>
      </div>
    </footer>
  );
}
