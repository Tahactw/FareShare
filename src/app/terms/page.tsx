import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "شروط الاستخدام",
  description: "شروط استخدام فير شير لمشاركة مشاوير طلبة جامعة هليوبوليس: التوثيق، الدفع الكاش، واشتراك السائق.",
  alternates: { canonical: "/terms/" },
  openGraph: { title: "شروط الاستخدام | فير شير", description: "شروط استخدام فير شير لمشاركة مشاوير طلبة جامعة هليوبوليس: التوثيق، الدفع الكاش، واشتراك السائق.", url: "/terms/" },
};

import Link from "next/link";
import Footer from "@/components/Footer";
import { FsLegalCrossNav } from "@/components/FsPolishC";
import { ArrowRight } from "lucide-react";

const sections = [
  {
    title: "١. طبيعة المنصة",
    body: "فير شير منصة لمطابقة طلبة جامعة هليوبوليس لمشاركة مشاوير العودة من الجامعة للبيت وتقاسم تكلفتها. المنصة وسيط للمطابقة والتواصل فقط، وليست شركة نقل ولا توظف سائقين.",
  },
  {
    title: "٢. مين يقدر يسجل",
    body: "التسجيل مقصور على طلبة جامعة هليوبوليس بإيميل جامعي (\u2066@hu.edu.eg\u2069). الدخول بـGoogle بالإيميل الجامعي يفعّل الحساب فورًا، أما التسجيل بالإيميل وكلمة السر فيتطلب إثبات طالب يخضع لمراجعة يدوية من إدارة المنصة، وتوثيق السائق والعربية يخضع لمراجعة يدوية دائمًا. أي حساب ببيانات غير صحيحة أو منتحلة يتم إيقافه فورًا.",
  },
  {
    title: "٣. التكلفة والدفع",
    body: "الدفع يتم مباشرة بين الطلبة كاش. في رحلات السائق: الراكب بيدفع الأجرة كاش للسائق لما يوصّله، وكلها بتروح له من غير أي نسبة. وفي تقسيم الطلبة: كل واحد بيدفع نصيبه كاش لمنظّم الجروب. المنصة ما بتستلمش فلوس الرحلات ولا بتاخد منها حاجة، ولا تضمن التحصيل ولا تتدخل في النزاعات المالية إلا بمراجعة البلاغات. السعر اللي شايفه الراكب هو كل اللي بيدفعه، من غير أي زيادة.",
  },
  {
    title: "٤. اشتراك السائق",
    body: "عشان السائق ينزّل رحلات، لازم يرفع رخصة القيادة ورخصة العربية وتوافق عليهم إدارة المنصة، وبعدين يدفع اشتراك ٢٠٠ جنيه كل شهر عبر إنستاباي ويرفع صورة التحويل. التفعيل بيتم بعد تأكيد الإدارة لاستلام الاشتراك، وبيفضل ساري لحد آخر الشهر. التجديد للشهر اللي بعده بيفتح في آخر ١٠ أيام من الشهر، فالسائق يقدر يدفع بدري ويكمل من أول الشهر الجديد من غير ما يقف ولا يوم. انتهاء الاشتراك بيمنع تنزيل رحلات جديدة لحد التجديد، ومبيأثرش على رحلات أو محادثات شغالة. السائق يقدر يلغي الاشتراك في أي وقت من صفحة الاشتراك، وبيرجع له باقي الشهر على إنستاباي اللي بيكتبه: مبلغ الرجوع بيتحسب على الأيام الباقية من الشهر المدفوع. من لحظة ما السائق يطلب الإلغاء ما يقدرش ينزّل رحلات جديدة، ويقدر يشترك تاني بعد ما الاسترداد يخلص ويوصله باقي الشهر على إنستاباي. أي رحلة شغالة ومحادثتها بيكملوا عادي. كل سائق له عربية واحدة بس متسجلة. الاشتراك الشهري ده هو دخل المنصة الوحيد — ما فيش أي نسبة بتتاخد من أجرة الرحلات.",
  },
  {
    title: "٥. مسؤوليات السائق والراكب",
    body: "السائق مسؤول عن سلامة سيارته وسريان رخصته والتزامه بقواعد المرور. الراكب مسؤول عن الحضور في نقطة التجمع في الميعاد المتفق عليه؛ التغيّب المتكرر بدون إشعار يعرض الحساب للتقييد أو الإيقاف.",
  },
  {
    title: "٦. مغادرة الجروب بدل إلغاء الرحلة",
    body: "الرحلات من جامعة هليوبوليس للبيت بس. مفيش زرار «إلغاء رحلة» — الخروج الوحيد هو مغادرة الجروب، وأي عضو يقدر يغادر في أي وقت. لو منشئ الرحلة غادر وفيه أعضاء تانيين، إدارة الجروب بتتنقل تلقائيًا للعضو اللي بعده والرحلة بتكمل؛ ولو كان لوحده، الرحلة بتتقفل. كل جروب ٤ كراسي بالكتير. الدفع كاش عند الوصول — للسائق في رحلات السائق، ولمنظّم الجروب في تقسيم الطلبة — ومفيش محفظة جوه التطبيق، والمنصة مش طرف في التحصيل ولا بتستلم أجرة الرحلة.",
  },
  {
    title: "٧. التتبع المباشر في رحلات السائق",
    body: "في رحلات السائقين، السائق يقدر يبدأ مشاركة موقع العربية مباشرة أثناء الرحلة، وبيشوفها أعضاء الرحلة بس على الخريطة مع الوقت المتوقع للوصول. المشاركة اختيارية وبيوقفها السائق في أي وقت، ومفيش تاريخ مواقع بيتحفظ ولا لينك عام للتتبع. رحلات تقاسم الطلبة من غير سائق مفيهاش تتبع.",
  },
  {
    title: "٨. الاستخدام المحظور وإيقاف الحسابات",
    body: "يُحظر استخدام المنصة لأي غرض غير مشاركة مشاوير الجامعة، أو مضايقة أي مستخدم، أو نشر بيانات غير صحيحة. إدارة المنصة لها حق تقييد أو إيقاف أي حساب يخالف هذه الشروط، ومراجعة البلاغات المقدمة من صفحة الأمان.",
  },
] as const;

const tldr = ["للطلبة بس: التسجيل بإيميل جامعة هليوبوليس، وتوثيق السائق والعربية بمراجعة يدوية.",
              "الأجرة كلها للسائق كاش — المنصة ما بتاخدش أي نسبة من رحلاتك.",
              "دخل المنصة الوحيد اشتراك السائق: ٢٠٠ جنيه شهريًا، والإلغاء في أي وقت وبيرجع باقي الشهر على إنستاباي.",
              "مفيش «إلغاء رحلة» — الخروج بمغادرة الجروب بس، ولو المنشئ خرج الإدارة بتتنقل تلقائيًا للي بعده."] as const;

export default function TermsPage() {
  return (
    <main dir="rtl" lang="ar" className="mx-auto w-full max-w-[430px] space-y-6 bg-[var(--fs-bg)] px-4 pb-28 pt-6 text-[14px] leading-relaxed text-[var(--fs-text)] md:max-w-[640px]">
      <Link
        href="/"
        className="tap inline-flex min-h-[44px] items-center gap-1.5 text-[14px] font-bold text-[var(--fs-brand-text)]"
      >
        <ArrowRight className="h-4 w-4" strokeWidth={2.4} />
        ارجع للرئيسية
      </Link>
      <header className="fs-rise">
        <p className="text-[12px] font-semibold text-[var(--fs-text-subtle)]">فير شير · جامعة هليوبوليس</p>
        <h1 className="mt-1 text-[26px] font-bold leading-[1.35] tracking-tight">شروط الاستخدام</h1>
        <div className="mt-3 flex flex-wrap gap-2">
          <span className="inline-flex items-center rounded-full bg-[var(--fs-surface-2)] px-3 py-1.5 text-[12px] font-semibold tabular-nums text-[var(--fs-text-muted)]">آخر تحديث: ١٧ ديسمبر ٢٠٢٦</span>
          <span className="inline-flex items-center rounded-full bg-[var(--fs-surface-2)] px-3 py-1.5 text-[12px] font-semibold tabular-nums text-[var(--fs-text-muted)]">قراءة في دقيقتين</span>
        </div>
      </header>

      <section aria-label="ملخص سريع" className="fs-rise fs-rise-1 rounded-[20px] border border-[rgba(255,150,5,0.4)] bg-[var(--fs-orange-soft)] p-5 shadow-[var(--fs-shadow-card)]">
        <h2 className="text-[16px] font-bold leading-snug">الملخص السريع ليك</h2>
        <ul className="mt-3 space-y-2.5">
          {tldr.map((line) => (
            <li key={line} className="flex gap-2.5 text-[14px] font-semibold leading-relaxed">
              <span aria-hidden="true" className="mt-[9px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#FF9605]" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="space-y-3">
        {sections.map((s, index) => {
          const title = s.title.replace(/^[٠-٩0-9]+[.．]\s*/, "");
          return (
            <section key={s.title} className="fs-card rounded-[20px] p-5">
              <h2 className="flex items-center gap-3 text-[16px] font-bold leading-snug">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--fs-orange-soft)] text-[13px] font-bold tabular-nums text-[var(--fs-brand-text)]">{index + 1}</span>
                {title}
              </h2>
              <p className="mt-3 max-w-[62ch] text-[14px] leading-[1.85] text-[var(--fs-text-muted)]">{s.body}</p>
            </section>
          );
        })}
      </div>
      <FsLegalCrossNav current="terms" />
      <Footer />
    </main>
  );
}
