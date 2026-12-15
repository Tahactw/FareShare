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
    <main className="mx-auto w-full max-w-[560px] px-5 pb-28 pt-8 md:pb-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <section className="fs-hero-glow relative">
        <span className="fs-eyebrow">
          <GraduationCap className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
          لطلبة جامعة هليوبوليس بس
        </span>
        <h1 className="fs-title mt-5 max-w-xl">
          مروّح فين
          <br />
          من الجامعة النهاردة؟
        </h1>
        <p className="fs-subtitle mt-4 max-w-lg">
          اتجمّع مع طلبة رايحين نفس منطقتك، اتكلموا واختاروا نقطة التجمع
          واتحركوا مع بعض — أو اركب مع سائق موثّق من الجامعة بسعر الكرسي
          اللي شايفه، من غير أي زيادة.
        </p>
        <div className="fs-route-line mt-6" aria-hidden="true">
          <span className="fs-route-dot" />
          <span className="text-[13px] font-extrabold text-[#F2F6F7]">الجامعة</span>
          <span className="fs-route-track" />
          <Car className="h-5 w-5 shrink-0 text-[#FFB03A]" strokeWidth={2.2} />
          <span className="fs-route-track" />
          <span className="text-[13px] font-extrabold text-[#F2F6F7]">البيت</span>
          <span className="fs-route-dot fs-route-dot-end" />
        </div>
        <LandingCtas />
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <span className="fs-trust-chip fs-trust-chip-verified">
            <BadgeCheck className="h-3.5 w-3.5" aria-hidden="true" /> طلبة الجامعة بس
          </span>
          <span className="fs-trust-chip">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> سائقين موثّقين من الإدارة
          </span>
          <span className="fs-trust-chip fs-trust-chip-brand">الدفع كاش لما توصل</span>
        </div>
        <div className="fs-premium-card mt-7 overflow-hidden px-4 pb-5 pt-2">
          <LottiePlayer src="/lottie/group.lottie" className="mx-auto h-52 w-52" />
          <p className="text-center text-[15px] font-extrabold text-[#F2F6F7]">
            طلبة زيك، على نفس الخط
          </p>
          <p className="mt-1 text-center text-[13px] font-bold leading-6 text-[#9BAEB3]">
            الجروب ٤ أماكن بالكتير — صغير، واضح، وبتعرف مين معاك قبل ما تتحرك
          </p>
        </div>
      <div className="mt-6">
          <InstallCard variant="landing" />
        </div>
      </section>

      <Reveal>
      <section className="mt-14" aria-labelledby="how-it-helps">
        <p className="fs-section-eyebrow">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="fs-section-title mt-1.5">
          فير شير بيوفّر عليك إزاي؟
        </h2>
        <p className="fs-subtitle mt-2 !text-sm">
          سواء معاك عربية أو بتدور على توصيلة مريحة، الكل كسبان.
        </p>

        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-2">
          <article className="fs-premium-card p-5">
            <div className="flex items-start gap-4">
              <span className="fs-icon-tile">
                <Users className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-[17px] font-extrabold leading-snug text-[#F2F6F7]">اتجمّع مع طلبة على خطك</h3>
                <p className="mt-2 text-sm font-semibold leading-7 text-[#9BAEB3]">
                  اختار منطقتك، ادخل غرفة طلبة رايحين نفس الاتجاه، واتفقوا في
                  الشات على نقطة التجمع والميعاد.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="fs-trust-chip">غرف تجمع فورية</span>
              <span className="fs-trust-chip">نقاط تجمع عند الجامعة</span>
            </div>
          </article>

          <article className="fs-premium-card p-5">
            <div className="flex items-start gap-4">
              <span className="fs-icon-tile fs-icon-tile-teal">
                <Car className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-[17px] font-extrabold leading-snug text-[#F2F6F7]">سوق واكسب</h3>
                <p className="mt-2 text-sm font-semibold leading-7 text-[#9BAEB3]">
                  لو معاك عربية وراجع من الجامعة أصلًا، اعرض الكراسي الفاضية.
                  الأجرة كلها ليك كاش لما توصّلهم — ما فيش نسبة بتتاخد منك، اشتراكك ٢٠٠ جنيه في الشهر بس.
                </p>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="fs-trust-chip">غطي مصاريف البنزين</span>
              <span className="fs-trust-chip">صحاب في الطريق</span>
            </div>
          </article>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-14" aria-labelledby="how-it-works">
        <p className="fs-section-eyebrow">من التسجيل للمشوار</p>
        <h2 id="how-it-works" className="fs-section-title mt-1.5">بيشتغل إزاي؟</h2>
        <p className="fs-subtitle mt-2 !text-sm">
          ٣ خطوات بسيطة وتكون جاهز لأول مشوار مع صحابك.
        </p>
        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-3">
          {steps.map(({ Icon, title, text }, i) => (
            <article
              key={title}
              className="fs-premium-card p-5"
            >
              <div className="flex items-center gap-3">
                <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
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
              <h3 className="mt-3.5 text-[16px] font-extrabold leading-snug text-[#F2F6F7]">{title}</h3>
              <p className="mt-1.5 text-sm font-semibold leading-7 text-[#9BAEB3]">{text}</p>
            </article>
          ))}
        </div>
      </section>
      </Reveal>


      <Reveal>
      <section className="fs-premium-card mt-14 p-6 text-center sm:p-8">
        <p className="flex items-center justify-center gap-1.5 text-sm font-bold text-[#FFB03A]">
          <ShieldCheck className="h-5 w-5" strokeWidth={2} />
          أمانك أولويتنا
        </p>
        <p className="fs-section-title mt-2">مجتمع صغير وآمن من صحابك</p>
        <p className="fs-subtitle mx-auto mt-2 max-w-md !text-sm">
          الحساب بإيميل الجامعة وإثبات طالب بيتراجع يدويًا، ونقطة التجمّع
          والتكلفة والمقاعد باينة قبل ما تتفق على أي مشوار.
        </p>
        <div className="mx-auto mt-5 grid max-w-md gap-3 text-start">
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-4 text-start">
            <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
              <AtSign className="h-5 w-5" strokeWidth={2} />
            </span>
            <div><p className="font-extrabold text-[#F2F6F7]">إيميل الجامعة بس</p><p className="mt-0.5 text-[13px] font-semibold leading-6 text-[#9BAEB3]">مفيش حد من برّه الجامعة يدخل الشبكة</p></div>
          </div>
          <div className="flex items-center gap-3 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-4 text-start">
            <span className="fs-icon-tile fs-icon-tile-teal !h-11 !w-11 !rounded-[14px]">
              <BadgeCheck className="h-5 w-5" strokeWidth={2} />
            </span>
            <div><p className="font-extrabold text-[#F2F6F7]">سائقين موثّقين يدويًا</p><p className="mt-0.5 text-[13px] font-semibold leading-6 text-[#9BAEB3]">رخصة السائق ورخصة العربية بيتراجعوا من الإدارة قبل أول رحلة</p></div>
          </div>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-14" aria-labelledby="faq-title">
        <p className="fs-section-eyebrow text-center">قبل ما تبدأ</p>
        <h2 id="faq-title" className="fs-section-title mt-1.5 text-center">أسئلة شائعة</h2>
        <p className="fs-subtitle mt-2 text-center !text-sm">
          كل اللي محتاج تعرفه عن استخدام فير شير في جامعة هليوبوليس.
        </p>
        <FaqList faqs={faqs} />
      </section>
      </Reveal>

      <Footer />
    </main>
  );
}
