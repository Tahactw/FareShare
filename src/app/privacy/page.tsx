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
    body: "بنجمع البيانات اللازمة لتشغيل المنصة بس: الاسم، الإيميل الجامعي، رقم الموبايل (اختياري وخاص)، النوع، الكلية، صورة البروفايل لو اخترت تحط واحدة، بيانات العربية للسائقين، وبيانات الرحلات اللي بتنشئها أو تحجزها، وموقع العربية المباشر أثناء رحلة السائق لو السائق فعّله (تفاصيله في قسم الموقع تحت)، ورسايل شات الرحلة، وصور إثباتات التوثيق اللي بترفعها، وبيانات إنستاباي اللي السائق بيكتبها لاسترداد الاشتراك، وبلاغات الأمان، وقائمة المحظورين، والتقييمات، ووجهة الرحلة ونقطة التجمع ومدة الانتظار اللي بتكتبها. ولو فعّلت الإشعارات، بنحفظ اشتراك الإشعارات بتاع جهازك عشان نوصّلها لك، وإشعاراتك جوه التطبيق بتتمسح تلقائيًا مع وصول إشعارات جديدة: المقروءة بعد ٣٠ يوم، وكلها بعد ٩٠ يوم. والتطبيق بيحفظ على جهازك نفسه إعدادات زي المظهر وحالة الجلسة (تخزين محلي في المتصفح) عشان يشتغل صح، من غير كوكيز إعلانات أو تتبع تسويقي.",
  },
  {
    title: "٢. إثباتات التوثيق",
    body: "لو سجلت بـGoogle بإيميل الجامعة مش بنطلب صورة بطاقة طالب أصلًا. إثبات الطالب (للتسجيل بالإيميل وكلمة السر) ورخصة القيادة وورق العربية وصورة تحويل اشتراك السائق (إنستاباي) — صور أو ملفات — بتتراجع يدويًا من إدارة المنصة لغرض التوثيق أو تأكيد الاشتراك فقط، وبتتخزن في مساحة تخزين خاصة ومبتتشاركش مع أي طرف تالت.",
  },
  {
    title: "٣. مين بيشوف بياناتك",
    body: "بياناتك لا تُباع ولا تُستخدم في إعلانات. تشغيل المنصة بيتم عبر مزوّدي خدمة (استضافة وقاعدة بيانات وتسجيل دخول Google لو اخترته) بيعالجوا البيانات اللازمة للتشغيل بس. من غير تسجيل دخول أصلًا، اللي بيتصفح الرحلات بيشوف بيانات الرحلة العامة بس: الوجهة ونقطة التجمع وميعاد التحرك والكراسي الفاضية وشرط النوع لو موجود وسعر الكرسي في رحلات السائق — من غير أسماء الأعضاء. وقبل ما ينضم، الطلبة الموثّقين بيشوفوا اسمك الأول وحرف من اسم عيلتك وكليتك وصورتك لو حاطط صورة ضمن أعضاء الجروب، ولو إنت سائق نوع عربيتك ولونها. رقم اللوحة بيظهر لأعضاء الرحلة بس بعد ما ينضموا. رقم موبايلك ومستنداتك مش بيظهروا لأي طالب — التنسيق بيتم من شات الرحلة نفسه. ولو الرحلة ليها شرط نوع للانضمام، الشرط ده بيظهر كشرط على الرحلة نفسها قبل ما تنضم.",
  },
  {
    title: "٤. الموقع الجغرافي المباشر",
    body: "التتبع المباشر بيشتغل في رحلات السائق بس (ومفيش تتبع في رحلات تقسيم الطلبة). السائق هو اللي بيشغّله ويوقفه بإيده، وبيشتغل طول ما التطبيق مفتوح في المقدمة. الموقع الدقيق بيظهر لأعضاء الرحلة المؤكدين بس، ومفيش أي لينك مشاركة عام، ومش بنحتفظ بسجل مواقع. لحساب المسار والوقت المتوقع، بتتبعت إحداثيات مقرّبة (لأقرب حوالي ١١١ متر، مش الموقع الدقيق) لخدمة خرائط خارجية (OSRM)، وصور الخريطة نفسها بتتحمّل من OpenStreetMap. لما السائق يوقف المشاركة بنحذف الإحداثيات، وبعد إعلان الوصول بثواني بتقف المشاركة وبتتحذف تلقائيًا، ولما الرحلة تخلص أو تتلغي بيتمسح الموقع من السيرفر على طول ومش بيظهر لأي عضو؛ ولو الحذف فشل بسبب الاتصال بيظهر للسائق تنبيه يقدر يعيد المحاولة منه. ولو طلبت تشوف المسافة التقريبية لنقطة التجمع، موقعك بيتحسب على جهازك بس ومش بيتبعت لينا ولا لأي حد، وزرار الاتجاهات بيفتح تطبيق الخرائط بإحداثيات نقطة التجمع بس.",
  },
  {
    title: "٥. حقوقك وحذف البيانات",
    body: "تقدر تعدّل بياناتك من صفحة حسابك في أي وقت. ولطلب حذف حسابك وبياناتك أو نسخة منها: سجّل دخول، وافتح صفحة الأمان، واختار نوع المشكلة: «طلب حذف أو تصدير بياناتي»، واكتب إنت عايز حذف ولا نسخة من بياناتك (من ١٠ لـ٢٠٠٠ حرف عشان الطلب يتبعت) — الطلب بيروح لإدارة المنصة وبيتراجع يدويًا، فهو مش حذف فوري بمجرد الإرسال، وبيتنفذ بعد المراجعة في أقرب وقت ممكن.",
  },
] as const;

const tldr = ["بنجمع اللي لازم لتشغيل المنصة بس، وبياناتك لا بتتباع ولا بتستخدم في إعلانات.",
              "صور التوثيق وصورة تحويل اشتراك السائق بتتراجع من الإدارة بس وبتتخزن في مساحة خاصة ومش بتظهر لأي طالب.",
              "رقم موبايلك مش بيظهر لأي مستخدم تاني، وتقدر تطلب حذف بياناتك في أي وقت.",
              "الموقع المباشر لرحلات السائق بس، وبيشوفه أعضاء الرحلة بس من غير لينك عام أو سجل مواقع."] as const;

export default function PrivacyPage() {
  return (
    <main aria-labelledby="privacy-heading" dir="rtl" lang="ar" className="mx-auto w-full max-w-[430px] space-y-6 bg-[var(--fs-bg)] px-4 pb-28 pt-6 text-[14px] leading-relaxed text-[var(--fs-text)] md:max-w-[640px]">
      <Link
        href="/"
        className="tap inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-bold text-[var(--fs-brand-text)]"
      >
        <ArrowRight className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
        ارجع للرئيسية
      </Link>
      <header className="fs-rise">
        <p className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">فير شير · جامعة هليوبوليس</p>
        <h1 id="privacy-heading" className="mt-1 text-[26px] font-bold leading-[1.35] tracking-tight">سياسة الخصوصية</h1>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="inline-flex items-center rounded-full bg-[var(--fs-surface-2)] px-3 py-1.5 text-[12px] font-semibold tabular-nums text-[var(--fs-text-muted)]"><time dateTime="2026-12-17">آخر تحديث: ١٧ ديسمبر ٢٠٢٦</time></span>
          <span className="inline-flex items-center rounded-full bg-[var(--fs-surface-2)] px-3 py-1.5 text-[12px] font-semibold tabular-nums text-[var(--fs-text-muted)]">قراءة في دقيقتين</span>
        </div>
      </header>

      <section aria-labelledby="legal-tldr-title" className="fs-rise fs-rise-1 rounded-[20px] border border-[color-mix(in_srgb,var(--fs-brand)_40%,transparent)] bg-[var(--fs-orange-soft)] p-5 shadow-[var(--fs-shadow-card)]">
        <h2 id="legal-tldr-title" className="text-[16px] font-bold leading-snug">الملخص السريع ليك</h2>
        <ul className="mt-3 space-y-2.5">
          {tldr.map((line) => (
            <li key={line} className="flex gap-2.5 text-[14px] font-semibold leading-relaxed">
              <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--fs-brand)]" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="space-y-3">
        {sections.map((s, index) => {
          const title = s.title.replace(/^[٠-٩0-9]+[.．]\s*/, "");
          return (
            <section key={s.title} aria-labelledby={`legal-section-${index + 1}-title`} className="fs-card rounded-[20px] p-5">
              <h2 id={`legal-section-${index + 1}-title`} className="flex items-center gap-3 text-[16px] font-bold leading-snug">
                <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-orange-soft)] text-[13px] font-bold tabular-nums text-[var(--fs-brand-text)]">{(index + 1).toLocaleString("ar-EG")}</span>
                {title}
              </h2>
              <p className="mt-3 max-w-[62ch] text-[14px] leading-[1.85] text-[var(--fs-text-muted)]">{s.body}</p>
            </section>
          );
        })}
      </div>
      <FsLegalCrossNav current="privacy" />
      <Footer current="privacy" />
    </main>
  );
}
