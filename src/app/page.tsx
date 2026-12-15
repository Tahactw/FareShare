import type { Metadata } from "next";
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
} from "lucide-react";
import LandingCtas from "@/components/LandingCtas";
import Reveal from "@/components/Reveal";
import FaqList from "@/components/FaqList";
import LottiePlayer from "@/components/LottiePlayer";
import { InstallCard } from "@/components/InstallApp";

const steps = [
  {
    Icon: UserCheck,
    title: "سجّل ووثّق حسابك",
    text: "سجّل بـGoogle بإيميل الجامعة وحسابك هيتفعّل فورًا. ولو سجلت بالإيميل وكلمة السر، ارفع صورة بطاقة الجامعة وهنراجعها يدويًا عشان الشبكة تفضل طلبة بس.",
  },
  {
    Icon: MapPin,
    title: "دوّر على رحلة أو اعمل جروب",
    text: "دوّر على رحلة شغالة دلوقتي بالسونار أو اعمل جروب واستنى الناس تنضم.",
  },
  {
    Icon: MessagesSquare,
    title: "اتكلموا واتقابلوا",
    text: "اتكلموا في غرفة الرحلة، اختاروا نقطة التجمع اللي تناسبكم، واتقابلوا هناك واتحركوا مع بعض.",
  },
] as const;

const faqs = [
  {
    q: "مين يقدر يستخدم فير شير؟",
    a: "طلبة جامعة هليوبوليس بس. لو سجلت بـGoogle بإيميل الجامعة (@hu.edu.eg) حسابك بيتفعّل على طول، ولو سجلت بالإيميل وكلمة السر إثبات الطالب بيتراجع يدويًا قبل ما تقدر تنضم للرحلات.",
  },
  {
    q: "بدفع إزاي؟",
    a: "كاش مباشرة للسائق لما يوصّلك. السعر المعروض هو سعر الكرسي اللي بيحدده السائق، وهو كل اللي بتدفعه — ما فيش أي زيادة عليك، والفلوس كلها بتروح للسائق.",
  },
  {
    q: "أقدر ألغي اشتراك السائق؟",
    a: "أيوه، في أي وقت من صفحة الاشتراك. الاشتراك بيتحسب على الشهر، فبيرجع لك باقي الشهر على إنستاباي على قد الأيام الباقية. بعد الإلغاء مش هتقدر تنزّل رحلات جديدة، وأي رحلة شغالة هتكمل عادي.",
  },
  {
    q: "إزاي بيتم توثيق الطالب؟",
    a: "أسهل طريقة: سجّل بـGoogle بإيميل الجامعة وحسابك هيتفعّل فورًا من غير صورة بطاقة. ولو سجلت بالإيميل وكلمة السر، هترفع صورة بطاقة الجامعة والإدارة هتراجعها يدويًا. توثيق السائق والعربية بيتراجع يدويًا في الحالتين، وبعد الموافقة السائق بيدفع اشتراك ٢٠٠ جنيه كل شهر إنستاباي عشان حسابه يتفعّل وينزّل رحلات، والأجرة كلها ليه من غير أي نسبة.",
  },
  {
    q: "بنتقابل فين؟",
    a: "في نقاط تجمّع ثابتة جوّه الجامعة، وبتتفقوا على التفاصيل الأخيرة في لوبي الرحلة قبل ما تتحركوا.",
  },
  {
    q: "أعمل إيه لو حصلت مشكلة في مشوار؟",
    a: "من صفحة الأمان تقدر تبعت بلاغ عن أي مشكلة أو تطلب حذف بياناتك، وأرقام الطوارئ موجودة هناك على طول.",
  },
] as const;


export const metadata: Metadata = {
  title: "فير شير | مشاوير طلبة جامعة هليوبوليس",
  description:
    "اتجمّع مع طلبة جامعة هليوبوليس رايحين نفس منطقتك في غرفة واحدة، أو اركب مع سائق موثّق من الجامعة — بتكلفة أقل وصحبة أحلى.",
  alternates: { canonical: "/" },
};

export default function LandingPage() {
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://fare-share.me/#organization",
        name: "فير شير | FareShare",
        url: "https://fare-share.me/",
        logo: {
          "@type": "ImageObject",
          url: "https://fare-share.me/icons/icon-512.png",
          width: 512,
          height: 512,
        },
      },
      {
        "@type": "WebSite",
        "@id": "https://fare-share.me/#website",
        name: "فير شير | FareShare",
        url: "https://fare-share.me/",
        inLanguage: "ar-EG",
        publisher: { "@id": "https://fare-share.me/#organization" },
        description:
          "مشاوير طلبة جامعة هليوبوليس، بتكلفة أقل وصحبة أحلى.",
      },
      {
        "@type": "WebApplication",
        "@id": "https://fare-share.me/#app",
        name: "فير شير | FareShare",
        url: "https://fare-share.me/",
        applicationCategory: "TravelApplication",
        operatingSystem: "Any",
        inLanguage: "ar-EG",
        publisher: { "@id": "https://fare-share.me/#organization" },
      },
      {
        "@type": "FAQPage",
        inLanguage: "ar-EG",
        mainEntity: faqs.map((faq) => ({
          "@type": "Question",
          name: faq.q,
          acceptedAnswer: { "@type": "Answer", text: faq.a },
        })),
      },
    ],
  };
  return (
    <main className="px-5 pb-28 pt-7 md:px-8 md:pb-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <section className="relative">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[rgba(255,150,5,0.14)] px-3 py-1.5 text-xs font-bold text-[#FFB03A]">
          <GraduationCap className="h-4 w-4" strokeWidth={2} />
          حصريًا لطلبة جامعة هليوبوليس
        </span>
        <h1 className="mt-4 max-w-xl text-[32px] font-extrabold leading-[1.3] tracking-tight text-[#F2F6F7]">
          رايح فين من الجامعة؟
        </h1>
        <p className="mt-3 max-w-lg text-[15px] leading-7 text-[#9BAEB3]">
          اتجمّع مع طلبة رايحين نفس منطقتك في غرفة واحدة: اتكلموا، اختاروا
          نقطة التجمع، واتحركوا مع بعض — أو اركب مع سائق موثّق من الجامعة.
        </p>
        <LandingCtas />
        <div className="mt-6 overflow-hidden rounded-[20px] bg-[#3B5259] px-4 py-5">
          <LottiePlayer src="/lottie/group.lottie" className="mx-auto h-52 w-52" />
          <p className="pb-1 text-center text-sm font-bold text-white/90">
            طلبة زيك، على نفس الخط
          </p>
        </div>
      <div className="mt-6">
          <InstallCard variant="landing" />
        </div>
      </section>

      <Reveal>
      <section className="mt-9" aria-labelledby="how-it-helps">
        <p className="text-sm font-bold text-[#FFB03A]">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="mt-1 text-2xl font-bold">
          فير شير بيوفّر عليك إزاي؟
        </h2>
        <p className="mt-1.5 text-sm leading-7 text-slate-500">
          سواء معاك عربية أو بتدور على توصيلة مريحة، الكل كسبان.
        </p>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <article className="fs-card p-5">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-100 text-sky-700">
                <Users className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-lg font-bold">اتجمّع مع طلبة على خطك</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">
                  اختار منطقتك، ادخل غرفة طلبة رايحين نفس الاتجاه، واتفقوا في
                  الشات على نقطة التجمع والميعاد.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">غرف تجمع فورية</span>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">نقاط تجمع عند الجامعة</span>
            </div>
          </article>

          <article className="fs-card p-5">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700">
                <Car className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-lg font-bold">سوق واكسب</h3>
                <p className="mt-2 text-sm leading-7 text-slate-600">
                  لو معاك عربية وراجع من الجامعة أصلًا، اعرض الكراسي الفاضية.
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
              className="fs-card p-5"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-[#FFB03A]">
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold text-[#171717] ${
                    "bg-[#FF9605]"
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
      <section className="mt-9 rounded-[20px] border border-[#2F3F44] bg-[#1E2A2E] p-6 text-center">
        <p className="flex items-center justify-center gap-1.5 text-sm font-bold text-[#FFB03A]">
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
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[rgba(255,150,5,0.14)] text-[#FFB03A]">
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
        <FaqList faqs={faqs} />
      </section>
      </Reveal>

      <Footer />
    </main>
  );
}
