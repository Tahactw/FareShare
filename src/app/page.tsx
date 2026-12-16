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
  AtSign,
  BadgeCheck,
  Wallet,
} from "lucide-react";
import LandingCtas from "@/components/LandingCtas";
import Reveal from "@/components/Reveal";
import FaqList from "@/components/FaqList";

const steps = [
  {
    Icon: UserCheck,
    title: "سجّل ووثّق حسابك",
    text: "سجّل بـ\u2066Google\u2069 بإيميل الجامعة وحسابك هيتفعّل فورًا. ولو سجلت بالإيميل وكلمة السر، ارفع صورة بطاقة الجامعة وهنراجعها يدويًا عشان الشبكة تفضل طلبة بس.",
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
    a: "طلبة جامعة هليوبوليس بس. لو سجلت بـ\u2066Google\u2069 بإيميل الجامعة (\u2066@hu.edu.eg\u2069) حسابك بيتفعّل على طول، ولو سجلت بالإيميل وكلمة السر إثبات الطالب بيتراجع يدويًا قبل ما تقدر تنضم للرحلات.",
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
    a: "أسهل طريقة: سجّل بـ\u2066Google\u2069 بإيميل الجامعة وحسابك هيتفعّل فورًا من غير صورة بطاقة. ولو سجلت بالإيميل وكلمة السر، هترفع صورة بطاقة الجامعة والإدارة هتراجعها يدويًا. توثيق السائق والعربية بيتراجع يدويًا في الحالتين، وبعد الموافقة السائق بيدفع اشتراك ٢٠٠ جنيه كل شهر إنستاباي عشان حسابه يتفعّل وينزّل رحلات، والأجرة كلها ليه من غير أي نسبة.",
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
    <main className="mx-auto w-full max-w-[560px] px-4 pb-24 pt-4 md:pb-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <section className="fs-hero-glow relative">
        <h1 className="mt-3 max-w-xl text-right text-[28px] font-extrabold leading-[1.25] tracking-[-0.01em] text-[var(--fs-text)]">
          مروّح فين
          <br />
          من الجامعة النهاردة؟
        </h1>
        <p className="mt-3 max-w-[34ch] text-right text-[15px] leading-[1.55] text-[var(--fs-text-muted)]">
          اتجمّع مع طلبة رايحين نفس منطقتك واقسموا المشوار، أو اركب مع طالب سائق موثّق بسعر واضح وكاش لما توصل.
        </p>
        <div className="fs-route-line mt-4" aria-hidden="true">
          <span className="fs-route-dot" />
          <span className="text-[12.5px] font-semibold text-[#F2F6F7]">الجامعة</span>
          <span className="fs-a-route-track" />
          <span className="fs-a-route-car"><Car className="h-4 w-4" strokeWidth={2.2} /></span>
          <span className="fs-a-route-track" />
          <span className="text-[12.5px] font-semibold text-[#F2F6F7]">البيت</span>
          <span className="fs-route-dot fs-route-dot-end" />
        </div>
        <LandingCtas />
        <div className="fs-a-trust-strip mt-3.5">
          <span className="fs-a-trust-badge">
            <ShieldCheck className="h-5 w-5 text-[var(--fs-brand-text)]" strokeWidth={2} aria-hidden="true" />
            سائقين موثّقين
          </span>
          <span className="fs-a-trust-badge">
            <Wallet className="h-5 w-5 text-[var(--fs-info)]" strokeWidth={2} aria-hidden="true" />
            كاش لما توصل
          </span>
        </div>
        {/* Gemini Hydrogen round 2: live UI preview card in the app
            palette replaces the purple taxi illustration. */}
        <div className="mt-4 rounded-[20px] border border-[var(--fs-border)] bg-[var(--fs-surface)] p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[15px] font-bold text-[var(--fs-text)]">
              مشوار واحد من الجامعة للبيت
            </p>
            <span className="shrink-0 rounded-full bg-[rgba(34,197,94,0.14)] px-2.5 py-1 text-[11px] font-bold text-[#22C55E]">
              جامعة هليوبوليس
            </span>
          </div>
          <div className="mt-4 flex items-center gap-2" aria-hidden="true">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#FF9605]" />
            <span className="text-[12.5px] font-semibold text-[var(--fs-text)]">الجامعة</span>
            <span className="h-[2px] flex-1 rounded bg-[#FF9605]" />
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#FF9605] bg-[rgba(255,150,5,0.14)] text-[#FF9605]">
              <Car className="h-4 w-4" strokeWidth={2.2} />
            </span>
            <span className="h-[2px] flex-1 rounded bg-[#22C55E]" />
            <span className="text-[12.5px] font-semibold text-[var(--fs-text)]">البيت</span>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#22C55E]" />
          </div>
          <div className="mt-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[#FF9605] bg-[rgba(255,150,5,0.14)] text-[#FF9605]">
                <BadgeCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
              </span>
              <span>
                <span className="block text-[13.5px] font-bold leading-5 text-[var(--fs-text)]">
                  سائق موثّق
                </span>
                <span className="block text-[12px] leading-4 text-[var(--fs-text-muted)]">
                  و٣ أماكن لطلبة هليوبوليس
                </span>
              </span>
            </div>
            <div className="flex -space-x-2" aria-hidden="true">
              {[0, 1, 2].map((seat) => (
                <span
                  key={seat}
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-dashed border-[#22C55E] bg-[rgba(34,197,94,0.14)] text-[#22C55E]"
                >
                  <Users className="h-4 w-4" strokeWidth={2} />
                </span>
              ))}
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <span className="rounded-full bg-[rgba(255,150,5,0.14)] px-2.5 py-1 text-[11.5px] font-bold text-[#FF9605]">
              كاش عند الوصول
            </span>
            <span className="rounded-full bg-[rgba(34,197,94,0.14)] px-2.5 py-1 text-[11.5px] font-bold text-[#22C55E]">
              الجروب ٤ أماكن بالكتير
            </span>
          </div>
        </div>
      </section>

      <Reveal>
      <section className="mt-10" aria-labelledby="how-it-helps">
        <p className="fs-section-eyebrow">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="fs-a-section-title mt-1.5">
          فير شير بيوفّر عليك إزاي؟
        </h2>
        <p className="fs-subtitle mt-2 !text-sm">
          سواء معاك عربية أو بتدور على توصيلة مريحة، الكل كسبان.
        </p>

        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-2">
          <article className="fs-a-card p-4">
            <div className="flex items-center gap-3">
              <span className="fs-icon-tile">
                <Users className="h-6 w-6" strokeWidth={2} />
              </span>
              <h3 className="fs-a-card-title">اتجمّع مع طلبة على خطك</h3>
            </div>
            <p className="fs-a-body mt-2.5">
              اختار منطقتك، ادخل غرفة طلبة رايحين نفس الاتجاه، واتفقوا في
              الشات على نقطة التجمع والميعاد.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="fs-trust-chip">غرف تجمع فورية</span>
              <span className="fs-trust-chip">نقاط تجمع عند الجامعة</span>
            </div>
          </article>

          <article className="fs-a-card p-4">
            <div className="flex items-center gap-3">
              <span className="fs-icon-tile fs-icon-tile-teal">
                <Car className="h-6 w-6" strokeWidth={2} />
              </span>
              <h3 className="fs-a-card-title">سوق واكسب</h3>
            </div>
            <p className="fs-a-body mt-2.5">
              لو معاك عربية وراجع من الجامعة أصلًا، اعرض الكراسي الفاضية والأجرة كلها ليك كاش.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="fs-trust-chip fs-a-chip-teal">اشتراك ٢٠٠ ج/شهر • ٠٪ عمولة</span>
              <span className="fs-trust-chip">غطي مصاريف البنزين</span>
            </div>
          </article>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-10" aria-labelledby="how-it-works">
        <p className="fs-section-eyebrow">من التسجيل للمشوار</p>
        <h2 id="how-it-works" className="fs-a-section-title mt-1.5">بيشتغل إزاي؟</h2>
        <p className="fs-subtitle mt-2 !text-sm">
          ٣ خطوات بسيطة وتكون جاهز لأول مشوار مع صحابك.
        </p>
        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-3">
          {steps.map(({ Icon, title, text }, i) => (
            <article
              key={title}
              className="fs-a-card p-4"
            >
              <div className="flex items-center gap-3">
                <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span className="rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-3 py-1 text-xs font-semibold text-[#9BAEB3]">
                  خطوة {new Intl.NumberFormat("ar-EG").format(i + 1)}
                </span>
              </div>
              <h3 className="fs-a-card-title mt-3">{title}</h3>
              <p className="fs-a-body mt-1.5">{text}</p>
            </article>
          ))}
        </div>
      </section>
      </Reveal>


      <Reveal>
      <section className="fs-a-card mt-10 p-5 text-center sm:p-6">
        <p className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#9BAEB3]">
          <ShieldCheck className="h-[18px] w-[18px] text-[#34D399]" strokeWidth={2} />
          أمانك أولويتنا
        </p>
        <p className="fs-a-section-title mt-2">مجتمع صغير وآمن من صحابك</p>
        <p className="fs-subtitle mx-auto mt-2 max-w-md !text-sm">
          الحساب بإيميل الجامعة وإثبات طالب بيتراجع يدويًا، ونقطة التجمّع
          والتكلفة والمقاعد باينة قبل ما تتفق على أي مشوار.
        </p>
        <div className="mx-auto mt-5 grid max-w-md gap-3 text-start">
          <div className="flex items-center gap-3 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 text-start">
            <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
              <AtSign className="h-5 w-5" strokeWidth={2} />
            </span>
            <div><p className="text-[15px] font-semibold text-[#F2F6F7]">إيميل الجامعة بس</p><p className="mt-0.5 text-[13px] leading-6 text-[#9BAEB3]">مفيش حد من برّه الجامعة يدخل الشبكة</p></div>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 text-start">
            <span className="fs-icon-tile fs-icon-tile-teal !h-11 !w-11 !rounded-[14px]">
              <BadgeCheck className="h-5 w-5" strokeWidth={2} />
            </span>
            <div><p className="text-[15px] font-semibold text-[#F2F6F7]">سائقين موثّقين يدويًا</p><p className="mt-0.5 text-[13px] leading-6 text-[#9BAEB3]">رخصة السائق ورخصة العربية بيتراجعوا من الإدارة قبل أول رحلة</p></div>
          </div>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-10" aria-labelledby="faq-title">
        <p className="fs-section-eyebrow text-center">قبل ما تبدأ</p>
        <h2 id="faq-title" className="fs-a-section-title mt-1.5 text-center">أسئلة شائعة</h2>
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
