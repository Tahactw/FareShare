import Link from "next/link";
import Footer from "@/components/Footer";
import {
  Car,
  Users,
  ShieldCheck,
  UserCheck,
  MapPin,
  MessagesSquare,
} from "lucide-react";
import SavingsCalculator from "@/components/SavingsCalculator";

const steps = [
  {
    Icon: UserCheck,
    title: "سجّل ووثّق حسابك",
    text: "حسابك بإيميل الجامعة، وإثبات الطالب بيتراجع يدويًا عشان الشبكة تفضل طلبة بس.",
  },
  {
    Icon: MapPin,
    title: "اختار خطك ونقطة التجمّع",
    text: "حدد منطقتك وميعادك، وهنطابقك مع طلبة رايحين نفس الاتجاه من نفس نقطة التجمّع.",
  },
  {
    Icon: MessagesSquare,
    title: "اتفقوا واقسموا التكلفة",
    text: "اتكلموا في لوبي الرحلة، اتقابلوا عند النقطة، وكل واحد يدفع نصيبه كاش أو InstaPay.",
  },
] as const;

const faqs = [
  {
    q: "مين يقدر يستخدم فير شير؟",
    a: "طلبة جامعة هليوبوليس بس. التسجيل بإيميل الجامعة (@hu.edu.eg)، وإثبات الطالب بيتراجع يدويًا قبل ما الحجز والمطابقة يتفتحوا.",
  },
  {
    q: "بدفع إزاي؟",
    a: "كاش أو InstaPay مباشرة للسائق بعد المشوار. السعر المعروض مشاركة في تكلفة المشوار الفعلية (وقود وطريق) وبيتقسم على الركّاب، والمنصة بتخصم رسوم خدمة ١٠٪ من مستحقات السائق مقابل تشغيل المنصة — الراكب بيدفع نفس السعر المعروض من غير أي زيادة.",
  },
  {
    q: "إزاي بيتم توثيق الطالب؟",
    a: "بعد إنشاء الحساب بترفع إثبات طالبك من صفحة حسابك، والإدارة بتراجعه يدويًا. بعد الموافقة تقدر تحجز وتطابق، وتضيف عربيتك لو هتسوق.",
  },
  {
    q: "بنتقابل فين؟",
    a: "في نقاط تجمّع محددة حوالين الجامعة وفي المناطق السكنية، وبتتفقوا على التفاصيل الأخيرة في لوبي الرحلة قبل ما تتحركوا.",
  },
  {
    q: "أعمل إيه لو حصلت مشكلة في مشوار؟",
    a: "من صفحة الأمان تقدر تبعت بلاغ عن أي مشكلة أو تطلب حذف بياناتك، وأرقام الطوارئ موجودة هناك على طول.",
  },
] as const;

export default function LandingPage() {
  return (
    <div className="px-5 pb-10 pt-7 md:px-8">
      <section className="rounded-[2rem] bg-[#3B82F6] px-6 py-9 text-white shadow-lg shadow-blue-600/20 md:px-10 md:py-12">
        <span className="inline-flex rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold text-blue-50">
          منصة مشاوير طلبة جامعة هليوبوليس
        </span>
        <h1 className="mt-5 max-w-xl text-4xl font-bold leading-[1.35] tracking-tight md:text-5xl md:leading-[1.3]">
          متدفعش تمن المشوار لوحدك
        </h1>
        <p className="mt-4 max-w-lg text-base leading-8 text-blue-50">
          روّح وارجع مع طلبة هليوبوليس اللي رايحين نفس الاتجاه. اقسموا التكلفة،
          وفلوسك تفضل في جيبك.
        </p>
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <Link
            href="/auth?mode=signup"
            className="tap flex items-center justify-center rounded-2xl border-2 border-white bg-white px-6 py-3 text-base font-extrabold text-[#1D4ED8] shadow-md transition hover:bg-blue-50"
          >
            اعمل حساب وابدأ
          </Link>
          <Link
            href="/auth?mode=signin"
            className="tap flex items-center justify-center rounded-2xl border border-white/40 bg-white/10 px-6 py-3 text-base font-bold text-white transition hover:bg-white/15"
          >
            تسجيل الدخول
          </Link>
          <Link
            href="/home"
            className="tap flex items-center justify-center gap-1 rounded-2xl px-4 py-3 text-base font-semibold text-blue-50 transition hover:bg-white/10"
          >
            شوف الرحلات الأول
          </Link>
        </div>
      </section>

      <section className="mt-9" aria-labelledby="how-it-helps">
        <p className="text-sm font-bold text-[#2563EB]">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="mt-1 text-2xl font-bold">
          فير شير بيوفّر عليك إزاي؟
        </h2>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
                <Users className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-lg font-bold">اركب وقسّم التكلفة</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">
                  اختار منطقتك، شوف رحلات طلبة على خطك، واحجز كرسي. السعر واضح
                  قبل ما تركب وكل واحد بيدفع نصيبه بس.
                </p>
              </div>
            </div>
          </article>

          <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <Car className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-lg font-bold">سوق واكسب</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">
                  لو معاك عربية ونازل الجامعة أصلًا، اعرض الكراسي الفاضية.
                  الطلبة يشاركوك تكلفة الطريق وإنت تستفيد من مشوارك.
                </p>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section className="mt-9" aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="text-2xl font-bold">بيشتغل إزاي؟</h2>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {steps.map(({ Icon, title, text }, i) => (
            <article
              key={title}
              className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#2563EB]">
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span className="text-sm font-bold text-slate-400">
                  خطوة {i + 1}
                </span>
              </div>
              <h3 className="mt-3 font-bold">{title}</h3>
              <p className="mt-1.5 text-sm leading-7 text-slate-600">{text}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="mt-9" aria-labelledby="savings-title">
        <h2 id="savings-title" className="text-2xl font-bold">هتوفّر كام؟</h2>
        <p className="mt-1 text-sm leading-7 text-slate-600">
          حرّك الأرقام على حسب مشوارك وشوف الفرق بنفسك — المعادلة والافتراضات
          مكتوبة تحت النتيجة.
        </p>
        <div className="mt-4">
          <SavingsCalculator />
        </div>
      </section>

      <section className="mt-9 rounded-3xl bg-sky-50 p-6 text-center">
        <ShieldCheck className="mx-auto h-8 w-8 text-[#2563EB]" strokeWidth={1.8} />
        <p className="mt-2 font-bold text-sky-950">مجتمع صغير وآمن من صحابك</p>
        <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-sky-800">
          الحساب بإيميل الجامعة وإثبات طالب بيتراجع يدويًا، ونقطة التجمّع
          والتكلفة والمقاعد باينة قبل ما تتفق على أي مشوار.
        </p>
      </section>

      <section className="mt-9" aria-labelledby="faq-title">
        <h2 id="faq-title" className="text-2xl font-bold">أسئلة شائعة</h2>
        <div className="mt-4 space-y-3">
          {faqs.map((faq) => (
            <details
              key={faq.q}
              className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm"
            >
              <summary className="cursor-pointer font-bold">{faq.q}</summary>
              <p className="mt-2 text-sm leading-7 text-slate-600">{faq.a}</p>
            </details>
          ))}
        </div>
      </section>

      <Footer />
    </div>
  );
}
