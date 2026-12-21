import { Suspense } from "react";
import type { Metadata, Viewport } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Chewy, IBM_Plex_Sans_Arabic } from "next/font/google";
import HeaderNav, { HeaderAvatar } from "@/components/HeaderNav";
import Logo from "@/components/Logo";
import BrandMark from "@/components/BrandMark";
import BottomNav from "@/components/BottomNav";
import MotionProvider from "@/components/MotionProvider";
import { ToastProvider } from "@/components/Toast";
import GlobalExtras from "@/components/GlobalExtras";
import NotificationsBell from "@/components/NotificationsBell";
import ConnectionStatusBar from "@/components/ConnectionStatusBar";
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
  // 500 dropped (issue #947): font-medium falls back to 400, saving
  // one preloaded woff2 (~34KB) on every route.
  weight: ["400", "600", "700"],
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
  // Required for env(safe-area-inset-*) to resolve to real values on
  // iOS (#1393): without viewport-fit=cover every safe-area clearance
  // in the app silently computes to 0 on notched iPhones, in both
  // Safari and the standalone PWA (black-translucent status bar).
  // Edge surfaces compensate: header pads the top inset, the shell
  // pads left/right (landscape), bottom surfaces pad the bottom.
  viewportFit: "cover",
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
        <ToastProvider>
        <MotionProvider>
        {/* Keyboard/screen-reader shortcut past the header into the page.
            Visually hidden until focused; targets the internal scroller
            (the window itself never scrolls in this shell). */}
        <a
          href="#app-scroll"
          className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-[calc(0.75rem+env(safe-area-inset-top))] focus:z-[90] focus:rounded-xl focus:bg-[var(--fs-brand)] focus:px-4 focus:py-2.5 focus:font-black focus:text-[var(--fs-on-brand)]"
        >
          تخطَّ إلى المحتوى
        </a>
        <GlobalExtras />
        <ConnectionStatusBar />
        {/* #1576: shell pinned fixed inset-0 (not in document flow) so a
            touch-scroll starting on the header/bottom bar can never
            move the page or open a black gap under the bar; only
            #app-scroll between them scrolls. */}
        <div className="fixed inset-0 mx-auto flex h-dvh w-full max-w-[430px] flex-col overflow-hidden bg-[var(--fs-bg)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:max-w-4xl lg:max-w-7xl">
          <header className="z-40 shrink-0 touch-none select-none border-b border-[var(--fs-border)] bg-[var(--fs-nav)] pt-[env(safe-area-inset-top)]">
            {/* Taha-approved Gemini home design (#1543): mobile header
                is menu (right, RTL start) + centred FareShare logo +
                bell (left); the theme toggle moved into the side
                drawer («الوضع النهاري») so the bar stays crisp.
                Desktop keeps logo start + nav + theme/bell/menu end. */}
            <div className="flex h-14 items-center justify-between px-4 md:px-6">
              <div className="order-1 flex w-11 shrink-0 items-center md:order-4 md:w-auto">
                <HeaderAvatar />
              </div>
              <Link
                href="/"
                className="tap order-2 inline-flex items-center gap-2 rounded-xl px-1 md:order-1"
                aria-label="فير شير - الصفحة الأولى"
              >
                <BrandMark className="h-7 w-7 shrink-0" />
                <span dir="ltr" className="text-[16px] font-black tracking-tight text-[var(--fs-text)]">
                  Fare<span className="text-[var(--fs-brand-text)]">Share</span>
                </span>
              </Link>
              <div className="order-3 hidden md:block">
                <HeaderNav />
              </div>
              <div className="order-4 flex w-11 shrink-0 items-center justify-end gap-2 md:order-3 md:w-auto">
                <span className="hidden md:inline-flex">
                  <ThemeToggleButton />
                </span>
                <NotificationsBell />
              </div>
            </div>
          </header>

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
                className="z-50 mx-auto h-[calc(4rem+env(safe-area-inset-bottom))] w-full max-w-[430px] shrink-0 touch-none select-none border-t border-[var(--fs-border)] bg-[var(--fs-nav)] md:hidden"
              />
            }
          >
            <BottomNav />
          </Suspense>
        </div>
        </MotionProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
