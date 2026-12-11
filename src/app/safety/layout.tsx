import type { Metadata } from "next";
import type { ReactNode } from "react";

// Segment layout only to carry metadata: safety/page.tsx is a client
// component and cannot export metadata itself.
export const metadata: Metadata = {
  title: "الأمان والبلاغات",
  description:
    "إرشادات الأمان في فير شير لطلبة جامعة هليوبوليس، أرقام الطوارئ، وإزاي تبعت بلاغ أو تطلب حذف بياناتك.",
  alternates: { canonical: "/safety/" },
  openGraph: {
    title: "الأمان والبلاغات | فير شير",
    description:
      "إرشادات الأمان في فير شير لطلبة جامعة هليوبوليس، أرقام الطوارئ، وإزاي تبعت بلاغ أو تطلب حذف بياناتك.",
    url: "/safety/",
  },
};

export default function SafetyLayout({ children }: { children: ReactNode }) {
  return children;
}
