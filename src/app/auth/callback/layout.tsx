import type { Metadata } from "next";
import type { ReactNode } from "react";

// Signed-in app surface: keep it out of search indexes (robots.ts also
// disallows crawling it). Segment layout only carries this metadata.
export const metadata: Metadata = {
  // Page title for the tab/history/screen reader. Suffix spelled out:
  // the parent auth layout's string title breaks the root template for
  // this nested segment (verified in build output). Still noindex.
  title: "تأكيد تسجيل الدخول | فير شير",
  robots: { index: false, follow: false },
};

export default function NoIndexLayout({ children }: { children: ReactNode }) {
  return children;
}
