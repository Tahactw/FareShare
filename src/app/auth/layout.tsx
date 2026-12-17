import type { Metadata } from "next";
import type { ReactNode } from "react";

// Segment layout only to carry metadata: auth/page.tsx is a client
// component (useSearchParams) and cannot export metadata itself.
export const metadata: Metadata = {
  title: "تسجيل الدخول وإنشاء حساب",
  description:
    "سجّل في فير شير بإيميل جامعة هليوبوليس، وبعد تفعيل حسابك شارك مشاويرك مع طلبة رايحين نفس منطقتك.",
  alternates: { canonical: "/auth/" },
  openGraph: {
    title: "تسجيل الدخول وإنشاء حساب | فير شير",
    description:
      "سجّل في فير شير بإيميل جامعة هليوبوليس، وبعد تفعيل حسابك شارك مشاويرك مع طلبة رايحين نفس منطقتك.",
    url: "/auth/",
  },
};

export default function AuthLayout({ children }: { children: ReactNode }) {
  return children;
}
