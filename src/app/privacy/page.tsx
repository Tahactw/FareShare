import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "سياسة الخصوصية",
  description: "إزاي فير شير بيجمع بيانات طلبة جامعة هليوبوليس وبيستخدمها وبيحميها، وحقك في حذف حسابك وبياناتك.",
  alternates: { canonical: "/privacy/" },
  openGraph: { title: "سياسة الخصوصية | فير شير", description: "إزاي فير شير بيجمع بيانات طلبة جامعة هليوبوليس وبيستخدمها وبيحميها، وحقك في حذف حسابك وبياناتك.", url: "/privacy/" },
};

import Link from "next/link";
import Footer from "@/components/Footer";
import { ArrowRight } from "lucide-react";

const sections = [
  {
    title: "١. البيانات اللي بنجمعها",
    body: "بنجمع البيانات اللازمة لتشغيل المنصة بس: الاسم، الإيميل الجامعي، رقم الموبايل، النوع، الكلية، صورة البروفايل لو اخترت تحط واحدة، بيانات العربية للسائقين، وبيانات الرحلات اللي بتنشئها أو تحجزها، ورسايل شات الرحلة، وصور إثباتات التوثيق اللي بترفعها. ولو فعّلت الإشعارات، بنحفظ اشتراك الإشعارات بتاع جهازك عشان نوصّلها لك.",
  },
  {
    title: "٢. إثباتات التوثيق",
    body: "لو سجلت بـGoogle بإيميل الجامعة مش بنطلب صورة بطاقة طالب أصلًا. صور بطاقة الطالب (للتسجيل بالإيميل وكلمة السر) ورخصة القيادة وورق العربية بتتراجع يدويًا من إدارة المنصة لغرض التوثيق فقط، وبتتخزن في مساحة تخزين خاصة ومبتتشاركش مع أي طرف تالت.",
  },
  {
    title: "٣. مين بيشوف بياناتك",
    body: "بياناتك لا تُباع ولا تُستخدم في إعلانات. اسمك الأول وصورتك (لو حاطط صورة) بيظهروا للطلبة المسجلين اللي بيشوفوا كارت رحلتك في السونار قبل ما ينضموا، وللناس اللي معاك في الرحلة جوه الشات. رقم موبايلك مبيظهرش لأي مستخدم تاني — التنسيق بيتم من شات الرحلة نفسه.",
  },
  {
    title: "٤. حقوقك وحذف البيانات",
    body: "تقدر تعدّل بياناتك من صفحة حسابك في أي وقت. ولطلب حذف حسابك وبياناتك نهائيًا: سجّل دخول، وافتح صفحة الأمان، وابعت بلاغ بعنوان «طلب حذف بيانات» — البلاغ بيروح لإدارة المنصة مباشرة وبيتنفذ في أقرب وقت ممكن.",
  },
] as const;

export default function PrivacyPage() {
  return (
    <main className="px-5 py-8 md:px-8">
      <Link
        href="/"
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-bold text-[#FFB03A]"
      >
        <ArrowRight className="h-4 w-4" />
        ارجع للرئيسية
      </Link>
      <h1 className="text-2xl font-bold">سياسة الخصوصية</h1>
      <p className="mt-1 text-sm text-slate-500">آخر تحديث: ١١ ديسمبر ٢٠٢٦</p>
      <div className="mt-6 space-y-6">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="text-lg font-bold">{s.title}</h2>
            <p className="mt-1.5 text-[15px] leading-8 text-slate-700">{s.body}</p>
          </section>
        ))}
      </div>
      <Footer />

    </main>
  );
}
