import Link from "next/link";
import { ArrowRight } from "lucide-react";

const sections = [
  {
    title: "١. طبيعة المنصة",
    body: "فير شير منصة لمطابقة طلبة جامعة هليوبوليس لمشاركة مشاوير الذهاب والعودة من الجامعة وتقاسم تكلفتها. المنصة وسيط للمطابقة والتواصل فقط، وليست شركة نقل ولا توظف سائقين.",
  },
  {
    title: "٢. مين يقدر يسجل",
    body: "التسجيل مقصور على طلبة جامعة هليوبوليس بإيميل جامعي (@hu.edu.eg) مع إثبات طالب يخضع لمراجعة يدوية من إدارة المنصة. أي حساب ببيانات غير صحيحة أو منتحلة يتم إيقافه فورًا.",
  },
  {
    title: "٣. التكلفة والدفع",
    body: "الأسعار المعروضة هي مشاركة في تكلفة المشوار الفعلية (وقود وطريق) وليست أجرة نقل تجارية. الدفع يتم مباشرة بين الطلبة كاش أو عبر InstaPay، والمنصة لا تستلم أموالًا ولا تضمن التحصيل ولا تتدخل في النزاعات المالية إلا بمراجعة البلاغات.",
  },
  {
    title: "٤. مسؤوليات السائق والراكب",
    body: "السائق مسؤول عن سلامة سيارته وسريان رخصته والتزامه بقواعد المرور. الراكب مسؤول عن الحضور في نقطة التجمع في الميعاد المتفق عليه؛ التغيّب المتكرر بدون إشعار يعرض الحساب للتقييد أو الإيقاف.",
  },
  {
    title: "٥. الاستخدام المحظور وإيقاف الحسابات",
    body: "يُحظر استخدام المنصة لأي غرض غير مشاركة مشاوير الجامعة، أو مضايقة أي مستخدم، أو نشر بيانات غير صحيحة. إدارة المنصة لها حق تقييد أو إيقاف أي حساب يخالف هذه الشروط، ومراجعة البلاغات المقدمة من صفحة الأمان.",
  },
] as const;

export default function TermsPage() {
  return (
    <div className="px-5 py-8 md:px-8">
      <Link
        href="/"
        className="mb-5 inline-flex items-center gap-1.5 text-sm font-bold text-[#2563EB]"
      >
        <ArrowRight className="h-4 w-4" />
        ارجع للرئيسية
      </Link>
      <h1 className="text-2xl font-bold">شروط الاستخدام</h1>
      <p className="mt-1 text-sm text-slate-500">آخر تحديث: ٩ ديسمبر ٢٠٢٦</p>
      <div className="mt-6 space-y-6">
        {sections.map((s) => (
          <section key={s.title}>
            <h2 className="text-lg font-bold">{s.title}</h2>
            <p className="mt-1.5 text-[15px] leading-8 text-slate-700">{s.body}</p>
          </section>
        ))}
      </div>
      <footer className="mt-10 border-t border-slate-200 pt-5 text-center">
        <p className="text-sm text-slate-500">
          فير شير — منصة مشاوير طلبة جامعة هليوبوليس.
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
          <Link href="/home" className="font-semibold text-slate-600 hover:text-[#2563EB]">تصفح الرحلات</Link>
          <Link href="/safety" className="font-semibold text-slate-600 hover:text-[#2563EB]">الأمان</Link>
          <Link href="/terms" className="font-semibold text-slate-600 hover:text-[#2563EB]">شروط الاستخدام</Link>
          <Link href="/privacy" className="font-semibold text-slate-600 hover:text-[#2563EB]">سياسة الخصوصية</Link>
        </div>
      </footer>
    </div>
  );
}
