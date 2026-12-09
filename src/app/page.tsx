import Link from "next/link";
import Footer from "@/components/Footer";
import {
  Car,
  Users,
  ShieldCheck,
  UserCheck,
  MapPin,
  MessagesSquare,
  GraduationCap,
  AtSign,
  BadgeCheck,
  ChevronDown,
} from "lucide-react";
import SavingsCalculator from "@/components/SavingsCalculator";
import LandingCtas from "@/components/LandingCtas";
import Reveal from "@/components/Reveal";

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
      <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-[#0B63E5] via-[#2B7FFF] to-[#3B82F6] px-6 py-9 text-white shadow-lg shadow-blue-600/25 md:px-10 md:py-12">
        <div aria-hidden="true" className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-white/10" />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -right-10 h-64 w-64 rounded-full bg-[#8B5CF6]/20" />
        <div className="relative">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold text-blue-50">
          <GraduationCap className="h-4 w-4" strokeWidth={2} />
          حصريًا لطلبة جامعة هليوبوليس
        </span>
        <h1 className="mt-5 max-w-xl text-4xl font-bold leading-[1.35] tracking-tight md:text-5xl md:leading-[1.3]">
          متدفعش تمن المشوار لوحدك
        </h1>
        <p className="mt-4 max-w-lg text-base leading-8 text-blue-50">
          روّح وارجع مع طلبة هليوبوليس اللي رايحين نفس الاتجاه. اقسموا التكلفة،
          وفلوسك تفضل في جيبك.
        </p>
        <LandingCtas />
        </div>
      </section>

      <Reveal>
      <section className="mt-9" aria-labelledby="how-it-helps">
        <p className="text-sm font-bold text-[#2563EB]">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="mt-1 text-2xl font-bold">
          فير شير بيوفّر عليك إزاي؟
        </h2>
        <p className="mt-1.5 text-sm leading-7 text-slate-500">
          سواء معاك عربية أو بتدور على توصيلة مريحة، الكل كسبان.
        </p>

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
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">سعر واضح مقدمًا</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">مواعيد مظبوطة</span>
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
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">غطي مصاريف البنزين</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">صحاب في الطريق</span>
            </div>
          </article>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-9" aria-labelledby="how-it-works">
        <h2 id="how-it-works" className="text-2xl font-bold">بيشتغل إزاي؟</h2>
        <p className="mt-1.5 text-sm leading-7 text-slate-500">
          ٣ خطوات بسيطة وتكون جاهز لأول مشوار مع صحابك.
        </p>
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
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold text-white ${
                    i % 2 ? "bg-[#8B5CF6]" : "bg-[#2563EB]"
                  }`}
                >
                  خطوة {new Intl.NumberFormat("ar-EG").format(i + 1)}
                </span>
              </div>
              <h3 className="mt-3 font-bold">{title}</h3>
              <p className="mt-1.5 text-sm leading-7 text-slate-600">{text}</p>
            </article>
          ))}
        </div>
      </section>
      </Reveal>

      <Reveal>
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
      </Reveal>

      <Reveal>
      <section className="mt-9 rounded-3xl bg-[#E4EBFF] p-6 text-center">
        <p className="flex items-center justify-center gap-1.5 text-sm font-bold text-[#2563EB]">
          <ShieldCheck className="h-5 w-5" strokeWidth={2} />
          أمانك أولويتنا
        </p>
        <p className="mt-2 text-xl font-bold text-sky-950">مجتمع صغير وآمن من صحابك</p>
        <p className="mx-auto mt-2 max-w-md text-sm leading-7 text-sky-800">
          الحساب بإيميل الجامعة وإثبات طالب بيتراجع يدويًا، ونقطة التجمّع
          والتكلفة والمقاعد باينة قبل ما تتفق على أي مشوار.
        </p>
        <div className="mx-auto mt-5 grid max-w-md gap-3 text-start">
          <div className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EBF3FF] text-[#2563EB]">
              <AtSign className="h-5 w-5" strokeWidth={2} />
            </span>
            <p className="font-bold text-slate-800">إيميل الجامعة فقط</p>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-white p-4 shadow-sm">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <BadgeCheck className="h-5 w-5" strokeWidth={2} />
            </span>
            <p className="font-bold text-slate-800">توثيق يدوي للطلاب</p>
          </div>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-9" aria-labelledby="faq-title">
        <h2 id="faq-title" className="text-center text-2xl font-bold">أسئلة شائعة</h2>
        <p className="mt-1.5 text-center text-sm leading-7 text-slate-500">
          كل اللي محتاج تعرفه عن استخدام فير شير في جامعة هليوبوليس.
        </p>
        <div className="mt-4 space-y-3">
          {faqs.map((faq) => (
            <details
              key={faq.q}
              className="rounded-2xl bg-white p-4 shadow-sm"
            >
              <summary className="flex cursor-pointer items-center justify-between gap-3 font-bold">
                <span>{faq.q}</span>
                <ChevronDown
                  className="faq-chevron h-5 w-5 shrink-0 text-slate-400"
                  strokeWidth={2}
                />
              </summary>
              <p className="mt-2 text-sm leading-7 text-slate-600">{faq.a}</p>
            </details>
          ))}
        </div>
      </section>
      </Reveal>

      <Footer />
    </div>
  );
}
