import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "سياسة الخصوصية",
  description: "إزاي فير شير بيجمع بيانات طلبة جامعة هليوبوليس وبيستخدمها وبيحميها، وحقك في حذف حسابك وبياناتك.",
  alternates: { canonical: "/privacy/" },
  openGraph: { title: "سياسة الخصوصية | فير شير", description: "إزاي فير شير بيجمع بيانات طلبة جامعة هليوبوليس وبيستخدمها وبيحميها، وحقك في حذف حسابك وبياناتك.", url: "/privacy/" },
};

import Link from "next/link";
import Footer from "@/components/Footer";
import { FsLegalCrossNav } from "@/components/FsPolishC";
import { ArrowRight } from "lucide-react";

const sections = [
  {
    title: "١. البيانات اللي بنجمعها",
    body: "بنجمع البيانات اللازمة لتشغيل المنصة بس: الاسم، الإيميل الجامعي، رقم الموبايل (اختياري وخاص)، النوع، الكلية، صورة البروفايل لو اخترت تحط واحدة، بيانات العربية للسائقين، وبيانات الرحلات اللي بتنشئها أو تحجزها، ورسايل شات الرحلة، وصور إثباتات التوثيق اللي بترفعها. ولو فعّلت الإشعارات، بنحفظ اشتراك الإشعارات بتاع جهازك عشان نوصّلها لك.",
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
    title: "٤. الموقع الجغرافي المباشر",
    body: "التتبع المباشر بيشتغل في رحلات السائق بس (ومفيش تتبع في رحلات تقسيم الطلبة). السائق هو اللي بيشغّله ويوقفه بإيده، وبيشتغل طول ما التطبيق مفتوح في المقدمة. الموقع بيظهر لأعضاء الرحلة المؤكدين بس، ومفيش أي لينك مشاركة عام، ومش بنحتفظ بسجل مواقع — أول ما السائق يوقف المشاركة إحداثياته بتتمسح فورًا. وصورة تحويل اشتراك السائق (إنستاباي) بتتراجع من الإدارة بس زي صور التوثيق، وبتتخزن في نفس المساحة الخاصة.",
  },
  {
    title: "٥. حقوقك وحذف البيانات",
    body: "تقدر تعدّل بياناتك من صفحة حسابك في أي وقت. ولطلب حذف حسابك وبياناتك نهائيًا: سجّل دخول، وافتح صفحة الأمان، وابعت بلاغ بعنوان «طلب حذف بيانات» — البلاغ بيروح لإدارة المنصة مباشرة وبيتنفذ في أقرب وقت ممكن.",
  },
] as const;

const tldr = ["بنجمع اللي لازم لتشغيل المنصة بس، وبياناتك لا بتتباع ولا بتستخدم في إعلانات.",
              "صور التوثيق بتتراجع من الإدارة بس وبتتخزن في مساحة خاصة.",
              "رقم موبايلك مش بيظهر لأي مستخدم تاني، وتقدر تطلب حذف بياناتك في أي وقت.",
              "الموقع المباشر لرحلات السائق بس، وبيشوفه أعضاء الرحلة بس من غير لينك عام أو سجل مواقع."] as const;

export default function PrivacyPage() {
  return (
    <main dir="rtl" lang="ar" className="mx-auto w-full max-w-[430px] px-4 pb-10 pt-6 md:max-w-[640px]">
      <Link
        href="/"
        className="tap mb-4 inline-flex min-h-[44px] items-center gap-1.5 text-sm font-extrabold text-[#FFB03A]"
      >
        <ArrowRight className="h-4 w-4" strokeWidth={2.4} />
        ارجع للرئيسية
      </Link>
      <header className="fs-hero fs-rise">
        <p className="fs-eyebrow">فير شير · جامعة هليوبوليس</p>
        <h1 className="fs-page-title mt-1.5">سياسة الخصوصية</h1>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <span className="fs-pill fs-pill-mute">آخر تحديث: ١٥ ديسمبر ٢٠٢٦</span>
          <span className="fs-pill fs-pill-mute">قراءة في دقيقتين</span>
        </div>
      </header>

      <section aria-label="ملخص سريع" className="fs-tldr fs-rise fs-rise-1 mt-4">
        <h2 className="text-base font-extrabold">الملخص السريع ليك</h2>
        <ul className="mt-2.5 space-y-2">
          {tldr.map((line) => (
            <li key={line} className="flex gap-2 text-sm font-bold leading-7">
              <span aria-hidden="true" className="mt-[11px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#FF9605]" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mt-4 space-y-3">
        {sections.map((s, index) => {
          const title = s.title.replace(/^[٠-٩0-9]+[.．]\s*/, "");
          return (
            <section key={s.title} className="fs-legal-card">
              <h2 className="flex items-center gap-2.5 text-base font-extrabold">
                <span className="fs-legal-num">{index + 1}</span>
                {title}
              </h2>
              <p className="mt-2.5 text-sm leading-[1.75] text-[var(--fs-text-muted)]">{s.body}</p>
            </section>
          );
        })}
      </div>
      <FsLegalCrossNav current="privacy" />
      <Footer />
    </main>
  );
}
