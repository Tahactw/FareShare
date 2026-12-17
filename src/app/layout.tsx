import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chewy, IBM_Plex_Sans_Arabic } from "next/font/google";
import HeaderNav, { HeaderAvatar } from "@/components/HeaderNav";
import Logo from "@/components/Logo";
import BrandMark from "@/components/BrandMark";
import BottomNav from "@/components/BottomNav";
import SmoothScroll from "@/components/SmoothScroll";
import ScrollProgress from "@/components/ScrollProgress";
import MotionProvider from "@/components/MotionProvider";
import { InstallManager } from "@/components/InstallApp";
import { PushManager } from "@/components/PushNotifications";
import NotificationsBell from "@/components/NotificationsBell";
import OfflineBanner from "@/components/OfflineBanner";
import { ThemeToggleButton } from "@/components/ThemeToggle";
import { THEME_COLORS, THEME_INIT_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Chewy draws the "Fare Share" lettering inside Taha's ink logo.
const chewy = Chewy({
  subsets: ["latin"],
  weight: ["400"],
  variable: "--font-chewy",
  display: "swap",
});

// Design System v2 (Gemini Hydrogen strong redesign, Taha 2026-12-16
// «لسة مش مبسوط من الفرونت ايند… تعديلات قوية»): IBM Plex Sans Arabic
// is the whole UI font. Playpen is gone from the UI — the logo wordmark
// is Chewy (MainButton), so nothing keeps Playpen.
const plex = IBM_Plex_Sans_Arabic({
  subsets: ["arabic"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plex",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://fare-share.me"),
  title: {
    default: "فير شير | FareShare",
    template: "%s | فير شير",
  },
  description: "مشاوير طلبة جامعة هليوبوليس، بتكلفة أقل وصحبة أحلى.",
  applicationName: "فير شير",
  manifest: "/manifest.webmanifest",
  openGraph: {
    type: "website",
    locale: "ar_EG",
    url: "/",
    siteName: "فير شير | FareShare",
    title: "فير شير | مشاوير طلبة جامعة هليوبوليس",
    description:
      "اتجمّع مع طلبة جامعة هليوبوليس رايحين نفس منطقتك، أو اركب مع سائق طالب موثّق — بتكلفة أقل وصحبة أحلى، والدفع كاش عند الوصول.",
    images: [
      {
        url: "/icons/icon-512.png",
        width: 512,
        height: 512,
        type: "image/png",
        alt: "فير شير | FareShare",
      },
    ],
  },
  twitter: {
    card: "summary",
    title: "فير شير | مشاوير طلبة جامعة هليوبوليس",
    description: "مشاوير طلبة جامعة هليوبوليس، بتكلفة أقل وصحبة أحلى.",
    images: ["/icons/icon-512.png"],
  },
  category: "travel",
  // iOS Safari auto-links number strings (prices, IDs) as tel: links
  // unless told not to; real phone links in the UI are explicit <a>.
  formatDetection: { telephone: false },
  robots: { index: true, follow: true },
  appleWebApp: {
    capable: true,
    title: "فير شير",
    statusBarStyle: "black-translucent",
  },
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
  // First paint follows the OS scheme; the inline theme script and the
  // toggle then pin the meta to the user's chosen theme (dark/light).
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLORS.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLORS.dark },
  ],
};

// The backend chunk now loads after hydration; warming the Supabase
// connection in parallel shaves the TLS handshake off the first query.
const supabaseOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL
      ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
      : null;
  } catch {
    return null;
  }
})();

export default function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  return (
    <html
      lang="ar-EG"
      dir="rtl"
      suppressHydrationWarning
      className={`${chewy.variable} ${plex.variable}`}
    >
      <head>
        {/* Apply the saved/system theme before first paint — no flash. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        {supabaseOrigin ? (
          <link rel="preconnect" href={supabaseOrigin} crossOrigin="anonymous" />
        ) : null}
        <MotionProvider>
        {/* Keyboard/screen-reader shortcut past the header into the page.
            Visually hidden until focused; targets the internal scroller
            (the window itself never scrolls in this shell). */}
        <a
          href="#app-scroll"
          className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-[90] focus:rounded-xl focus:bg-[#FF9605] focus:px-4 focus:py-2.5 focus:font-black focus:text-[#171717]"
        >
          تخطَّ إلى المحتوى
        </a>
        <InstallManager />
        <PushManager />
        <Suspense fallback={null}><SmoothScroll /></Suspense>
        <ScrollProgress />
        <div className="mx-auto flex h-svh w-full max-w-[430px] flex-col overflow-hidden bg-[var(--fs-bg)] md:max-w-4xl lg:max-w-7xl">
          <header className="z-40 shrink-0 border-b border-[var(--fs-border)] bg-[var(--fs-nav)]">
            <div className="flex h-14 items-center justify-between px-4 md:px-6">
              <Link
                href="/"
                className="tap inline-flex items-center gap-2 rounded-xl px-1"
                aria-label="فير شير - الصفحة الأولى"
              >
                <BrandMark className="h-7 w-7 shrink-0" />
                <span dir="ltr" className="text-[16px] font-black tracking-tight text-[var(--fs-text)]">
                  Fare<span className="text-[var(--fs-brand-text)]">Share</span>
                </span>
              </Link>
              <HeaderNav />
              <div className="flex items-center gap-2">
                {/* Round 11 (Gemini): no جامعة هليوبوليس capsule in the
                    header — landing/auth/home already carry the
                    university badge/context line, so the capsule was a
                    duplicate crowding every screen. BrandMark +
                    FareShare above is the unified header identity on
                    all pages; Taha's logo stays in the BottomNav
                    medallion pending his decision. */}
                <ThemeToggleButton />
                <NotificationsBell />
                <HeaderAvatar />
              </div>
            </div>
          </header>

          {/* Issue #812: persistent offline banner below the header,
              above #app-scroll, on every route in the shell. */}
          <OfflineBanner />

          {/* The scroller is a plain div, NOT <main>: every page renders
              its own single <main> landmark inside it (nested mains were
              invalid and confused landmark navigation). */}
          <div
            id="app-scroll"
            tabIndex={-1}
            className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-28 outline-none"
          >
            <Suspense
              fallback={
                <div
                  role="status"
                  className="flex min-h-[50svh] items-center justify-center"
                >
                  <span className="sr-only">بنحمّل الصفحة</span>
                  <Logo className="h-20 w-20" />
                </div>
              }
            >
              {children}
            </Suspense>
          </div>

          <Suspense
            fallback={
              <div
                aria-hidden="true"
                className="z-50 mx-auto h-[calc(4rem+env(safe-area-inset-bottom))] w-full max-w-[430px] shrink-0 border-t border-[var(--fs-border)] bg-[var(--fs-nav)] md:hidden"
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
