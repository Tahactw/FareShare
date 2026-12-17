import type { Metadata } from "next";
import type { ReactNode } from "react";

// Signed-in app surface: keep it out of search indexes (robots.ts also
// disallows crawling it). Segment layout only carries this metadata.
export const metadata: Metadata = {
  // Page title for the tab/history/screen reader (root template appends
  // «| فير شير»); without it every signed-in page read as the generic
  // root default. Still noindex below.
  title: "تأكيد تسجيل الدخول",
  robots: { index: false, follow: false },
};

export default function NoIndexLayout({ children }: { children: ReactNode }) {
  return children;
}
