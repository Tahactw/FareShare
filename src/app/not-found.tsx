import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "الصفحة مش موجودة",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main className="flex min-h-[60svh] flex-col items-center justify-center px-5 py-10 text-center">
      <p className="text-5xl font-black text-[#FFB03A]" aria-hidden="true">
        ٤٠٤
      </p>
      <h1 className="mt-4 text-2xl font-black text-[#F2F6F7]">
        الصفحة دي مش موجودة
      </h1>
      <p className="mt-2 max-w-sm text-sm font-bold leading-6 text-[#9BAEB3]">
        يمكن الرابط قديم أو اتغيّر، أو الرحلة خلصت أو اتشالت أو مش متاحة لحسابك. ارجع
        للرئيسية وكمّل مشوارك من هناك، ولو محتاج مساعدة افتح صفحة
        الأمان والمساعدة.
      </p>
      <Link
        href="/"
        aria-label="ارجع للصفحة الرئيسية"
        className="tap mt-6 flex items-center justify-center rounded-2xl bg-[#FF9605] px-6 py-3.5 font-extrabold text-[#171717]"
      >
        ارجع للرئيسية
      </Link>
      <Link
        href="/safety"
        aria-label="افتح صفحة الأمان والمساعدة"
        className="tap mt-3 flex items-center justify-center rounded-2xl border border-[#2F3F44] px-6 py-3 font-extrabold text-[#F2F6F7]"
      >
        الأمان والمساعدة
      </Link>
    </main>
  );
}
