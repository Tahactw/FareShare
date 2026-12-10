import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Fredoka, IBM_Plex_Sans_Arabic, Playpen_Sans_Arabic } from "next/font/google";
import HeaderNav from "@/components/HeaderNav";
import Logo from "@/components/Logo";
import BottomNav from "@/components/BottomNav";
import SmoothScroll from "@/components/SmoothScroll";
import ScrollProgress from "@/components/ScrollProgress";
import MotionProvider from "@/components/MotionProvider";
import "./globals.css";

const plexArabic = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex-arabic",
  display: "swap",
});

// Fredoka draws the "Fare Share" lettering inside Taha's Main Button logo.
const fredoka = Fredoka({
  subsets: ["latin"],
  weight: ["700"],
  variable: "--font-fredoka",
  display: "swap",
});

// Playpen Sans Arabic is the lettering of Taha's ink-edged CTA buttons.
const playpen = Playpen_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["800"],
  variable: "--font-playpen",
  display: "swap",
});

export const metadata: Metadata = {
  title: "فير شير | FareShare",
  description: "مشاوير طلبة جامعة هليوبوليس، بتكلفة أقل وصحبة أحلى.",
  applicationName: "فير شير",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/icons/logo.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/icon-180.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#12181A",
};

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="ar" dir="rtl" className={`${plexArabic.variable} ${fredoka.variable} ${playpen.variable}`}>
      <body>
        <MotionProvider>
        <SmoothScroll />
        <ScrollProgress />
        <div className="mx-auto min-h-svh w-full max-w-[430px] bg-[#12181A] md:max-w-4xl lg:max-w-7xl">
          <header className="sticky top-0 z-40 border-b border-[#2F3F44] bg-[#161E21]/95 backdrop-blur">
            <div className="flex h-[72px] items-center justify-between px-4 md:px-6">
              <Link
                href="/"
                className="fs-mainbtn tap inline-flex items-center rounded-xl px-1"
                aria-label="فير شير - الصفحة الأولى"
              >
                <Logo className="h-[60px] w-[60px] shrink-0" />
              </Link>
              <HeaderNav />
              <span className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-bold text-sky-700 md:hidden">
                طلبة هليوبوليس
              </span>
            </div>
          </header>

          <main className="min-h-[calc(100svh-9rem)] pb-24 md:pb-10">
            <Suspense
              fallback={
                <div className="flex min-h-[50svh] items-center justify-center" aria-label="بنحمّل الصفحة">
                  <Logo className="h-20 w-20" />
                </div>
              }
            >
              {children}
            </Suspense>
          </main>

          <Suspense
            fallback={
              <div
                aria-hidden="true"
                className="fixed inset-x-0 bottom-0 z-50 mx-auto h-[calc(4rem+env(safe-area-inset-bottom))] w-full max-w-[430px] border-t border-[#2F3F44] bg-[#161E21] md:hidden"
              />
            }
          >
            <BottomNav />
          </Suspense>
        </div>
        </MotionProvider>
      </body>
    </html>
  );
}
