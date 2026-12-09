import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { IBM_Plex_Sans_Arabic } from "next/font/google";
import { Car, Home, Compass, Wallet, User } from "lucide-react";
import "./globals.css";

const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-arabic",
  display: "swap",
});

export const metadata: Metadata = {
  title: "فير شير | FareShare",
  description: "مشاوير طلبة جامعة هليوبوليس، بتكلفة أقل وصحبة أحلى.",
  applicationName: "فير شير",
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#3B82F6",
};

const navItems = [
  { href: "/home", label: "الرئيسية", Icon: Home },
  { href: "/trips/mine", label: "رحلاتي", Icon: Compass },
  { href: "/driver/earnings", label: "محفظتي", Icon: Wallet },
  { href: "/profile", label: "حسابي", Icon: User },
] as const;

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" className={plexArabic.variable}>
      <body>
        <div className="mx-auto min-h-dvh w-full max-w-[430px] bg-[#F6F7F9] md:max-w-3xl lg:max-w-5xl">
          <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
            <div className="flex h-16 items-center justify-between px-4 md:px-6">
              <Link
                href="/"
                className="tap inline-flex items-center gap-2 rounded-xl px-1 text-xl font-bold text-slate-950"
                aria-label="فير شير - الصفحة الأولى"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#3B82F6] text-white">
                  <Car className="h-5 w-5" strokeWidth={2.2} />
                </span>
                فير شير
              </Link>
              <nav className="hidden items-center gap-1 md:flex" aria-label="التنقل الرئيسي">
                {navItems.map(({ href, label }) => (
                  <Link
                    key={href}
                    href={href}
                    className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-sky-50 hover:text-sky-700"
                  >
                    {label}
                  </Link>
                ))}
              </nav>
              <span className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-700 md:hidden">
                طلبة هليوبوليس
              </span>
            </div>
          </header>

          <main className="min-h-[calc(100dvh-9rem)] pb-24 md:pb-10">
            <Suspense fallback={null}>{children}</Suspense>
          </main>

          <nav
            className="fixed inset-x-0 bottom-0 z-50 mx-auto w-full max-w-[430px] border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
            aria-label="التنقل الرئيسي"
          >
            <div className="grid grid-cols-4 px-1 pt-1">
              {navItems.map(({ href, label, Icon }) => (
                <Link
                  key={href}
                  href={href}
                  className="tap flex flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-bold text-slate-600 transition hover:bg-sky-50 hover:text-sky-700"
                >
                  <Icon className="h-5 w-5" strokeWidth={2} />
                  <span>{label}</span>
                </Link>
              ))}
            </div>
          </nav>
        </div>
      </body>
    </html>
  );
}
