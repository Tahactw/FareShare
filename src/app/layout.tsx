import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "فير شير | FareShare",
  description: "مشاوير طلبة جامعة هليوبوليس، بتكلفة أقل وصحبة أحلى.",
  applicationName: "فير شير",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0ea5e9",
};

const navItems = [
  { href: "/home", label: "الرئيسية", icon: "🏠" },
  { href: "/trips/mine", label: "رحلاتي", icon: "🧭" },
  { href: "/driver/earnings", label: "محفظتي", icon: "👛" },
  { href: "/profile", label: "حسابي", icon: "👤" },
] as const;

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>
        <div className="mx-auto min-h-dvh w-full max-w-[430px] bg-[#f6f7f9] shadow-xl shadow-slate-900/5">
          <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
            <div className="flex h-16 items-center justify-between px-4">
              <Link
                href="/"
                className="tap inline-flex items-center gap-2 rounded-xl px-2 text-xl font-extrabold text-slate-950"
                aria-label="فير شير - الصفحة الأولى"
              >
                <span>🚗 فير شير</span>
              </Link>
              <span className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-700">
                طلبة هليوبوليس
              </span>
            </div>
          </header>

          <main className="min-h-[calc(100dvh-9rem)] pb-28"><Suspense fallback={null}>{children}</Suspense></main>

          <nav
            className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[430px] border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
            aria-label="التنقل الرئيسي"
          >
            <div className="grid grid-cols-4 px-1 pt-1">
              {navItems.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="tap flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-bold text-slate-600 transition hover:bg-sky-50 hover:text-sky-700"
                >
                  <span aria-hidden="true" className="text-xl leading-none">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </Link>
              ))}
            </div>
          </nav>
        </div>
      </body>
    </html>
  );
}
