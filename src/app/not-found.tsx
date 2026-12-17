import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "الصفحة مش موجودة",
  description:
    "الصفحة اللي بتدوّر عليها مش موجودة أو اتنقلت. ارجع للرئيسية وكمّل مشوارك من هناك.",
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <main aria-labelledby="not-found-title" className="flex min-h-[60svh] flex-col items-center justify-center px-5 py-10 text-center">
      <p className="text-5xl font-black text-[var(--fs-brand-text)]" aria-hidden="true">
        ٤٠٤
      </p>
      <h1 id="not-found-title" className="mt-4 text-2xl font-black text-[var(--fs-text)]">
        الصفحة دي مش موجودة
      </h1>
      <p className="mt-2 max-w-sm text-sm font-bold leading-6 text-[var(--fs-text-muted)]">
        اتأكد إن الرابط مكتوب صح، ويمكن يكون قديم أو اتغيّر، أو الرحلة خلصت أو اتشالت أو مش متاحة لحسابك. ارجع
        للرئيسية وكمّل مشوارك من هناك، ولو محتاج مساعدة افتح صفحة
        الأمان والمساعدة.
      </p>
      <Link
        href="/"
        aria-label="ارجع للصفحة الرئيسية"
        className="tap mt-6 flex min-h-[52px] w-full max-w-sm items-center justify-center rounded-2xl bg-[var(--fs-brand)] px-6 py-3.5 font-extrabold text-[var(--fs-on-brand)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand-text)]"
      >
        ارجع للرئيسية
      </Link>
      <Link
        href="/safety"
        aria-label="افتح صفحة الأمان والمساعدة"
        className="tap mt-3 flex min-h-[52px] w-full max-w-sm items-center justify-center rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] px-6 py-3 font-extrabold text-[var(--fs-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fs-brand-text)]"
      >
        الأمان والمساعدة
      </Link>
    </main>
  );
}
