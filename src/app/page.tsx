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
  Wallet,
} from "lucide-react";
import LandingCtas from "@/components/LandingCtas";
import Reveal from "@/components/Reveal";
import FaqList from "@/components/FaqList";
import { InstallCard } from "@/components/InstallApp";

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
    <main className="mx-auto w-full max-w-[560px] px-4 pb-24 pt-6 md:pb-12">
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
        <h1 className="fs-title mt-4 max-w-xl">
          مروّح فين
          <br />
          من الجامعة النهاردة؟
        </h1>
        <p className="fs-subtitle mt-3 max-w-lg">
          اتجمّع مع طلبة رايحين نفس منطقتك، اتكلموا واختاروا نقطة التجمع
          واتحركوا مع بعض — أو اركب مع سائق موثّق من الجامعة بسعر الكرسي
          اللي شايفه، من غير أي زيادة.
        </p>
        <div className="fs-route-line mt-5" aria-hidden="true">
          <span className="fs-route-dot" />
          <span className="text-[12.5px] font-semibold text-[#F2F6F7]">الجامعة</span>
          <span className="fs-route-track" />
          <Car className="h-[18px] w-[18px] shrink-0 text-[#9BAEB3]" strokeWidth={2} />
          <span className="fs-route-track" />
          <span className="text-[12.5px] font-semibold text-[#F2F6F7]">البيت</span>
          <span className="fs-route-dot fs-route-dot-end" />
        </div>
        <LandingCtas />
        <div className="fs-trust-row mt-4">
          <span className="fs-trust-item">
            <span className="fs-trust-icon fs-trust-icon-teal">
              <BadgeCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </span>
            طلبة الجامعة بس
          </span>
          <span className="fs-trust-item">
            <span className="fs-trust-icon fs-trust-icon-brand">
              <ShieldCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </span>
            سائقين موثّقين
          </span>
          <span className="fs-trust-item">
            <span className="fs-trust-icon fs-trust-icon-info">
              <Wallet className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </span>
            كاش لما توصل
          </span>
        </div>
        <div className="fs-premium-card mt-5 overflow-hidden">
          <HeroScene />
          <div className="px-4 pb-4 pt-3.5">
            <p className="text-[15px] font-semibold text-[#F2F6F7]">
              طلبة زيك، على نفس الخط
            </p>
            <p className="mt-1 text-[13px] leading-6 text-[#9BAEB3]">
              الجروب ٤ أماكن بالكتير، وبتعرف مين معاك قبل ما تتحرك.
            </p>
          </div>
        </div>
      <div className="mt-4">
          <InstallCard variant="landing" />
        </div>
      </section>

      <Reveal>
      <section className="mt-10" aria-labelledby="how-it-helps">
        <p className="fs-section-eyebrow">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="fs-section-title mt-1.5">
          فير شير بيوفّر عليك إزاي؟
        </h2>
        <p className="fs-subtitle mt-2 !text-sm">
          سواء معاك عربية أو بتدور على توصيلة مريحة، الكل كسبان.
        </p>

        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-2">
          <article className="fs-premium-card p-4">
            <div className="flex items-start gap-4">
              <span className="fs-icon-tile">
                <Users className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-[16px] font-semibold leading-snug text-[#F2F6F7]">اتجمّع مع طلبة على خطك</h3>
                <p className="mt-1.5 text-sm leading-6 text-[#9BAEB3]">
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

          <article className="fs-premium-card p-4">
            <div className="flex items-start gap-4">
              <span className="fs-icon-tile fs-icon-tile-teal">
                <Car className="h-6 w-6" strokeWidth={2} />
              </span>
              <div>
                <h3 className="text-[16px] font-semibold leading-snug text-[#F2F6F7]">سوق واكسب</h3>
                <p className="mt-1.5 text-sm leading-6 text-[#9BAEB3]">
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
      <section className="mt-10" aria-labelledby="how-it-works">
        <p className="fs-section-eyebrow">من التسجيل للمشوار</p>
        <h2 id="how-it-works" className="fs-section-title mt-1.5">بيشتغل إزاي؟</h2>
        <p className="fs-subtitle mt-2 !text-sm">
          ٣ خطوات بسيطة وتكون جاهز لأول مشوار مع صحابك.
        </p>
        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-3">
          {steps.map(({ Icon, title, text }, i) => (
            <article
              key={title}
              className="fs-premium-card p-4"
            >
              <div className="flex items-center gap-3">
                <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </span>
                <span className="rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-3 py-1 text-xs font-semibold text-[#9BAEB3]">
                  خطوة {new Intl.NumberFormat("ar-EG").format(i + 1)}
                </span>
              </div>
              <h3 className="mt-3 text-[15px] font-semibold leading-snug text-[#F2F6F7]">{title}</h3>
              <p className="mt-1.5 text-sm leading-6 text-[#9BAEB3]">{text}</p>
            </article>
          ))}
        </div>
      </section>
      </Reveal>


      <Reveal>
      <section className="fs-premium-card mt-10 p-5 text-center sm:p-6">
        <p className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#9BAEB3]">
          <ShieldCheck className="h-[18px] w-[18px] text-[#34D399]" strokeWidth={2} />
          أمانك أولويتنا
        </p>
        <p className="fs-section-title mt-2">مجتمع صغير وآمن من صحابك</p>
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

/**
 * Landing hero visual (quality pass #2, round 3): layered dusk scene in
 * the same visual language as the onboarding canvas — indigo sky with
 * moon + light shafts, far skyline, domed campus block and home block
 * with signs, palms and streetlights, perspective road, and a detailed
 * sedan with headlight beam. Static SVG: always paints (the old
 * dotLottie card rendered blank when its CDN WASM could not load), no
 * JS, identical in both themes like an illustration card.
 */
function HeroScene() {
  return (
    <svg
      viewBox="0 0 360 220"
      className="block h-auto w-full"
      role="img"
      aria-label="عربية طلبة طالعة من الجامعة للبيت وقت الغروب"
    >
      <defs>
        <linearGradient id="fsSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#17102B" />
          <stop offset="55%" stopColor="#33204A" />
          <stop offset="100%" stopColor="#5C3350" />
        </linearGradient>
        <radialGradient id="fsMoonGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFE9C4" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#FFE9C4" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="fsCampus" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#4B3457" />
          <stop offset="100%" stopColor="#2E1F3D" />
        </linearGradient>
        <linearGradient id="fsHomeB" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#3D2A4A" />
          <stop offset="100%" stopColor="#281B38" />
        </linearGradient>
        <linearGradient id="fsRoad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1D2733" />
          <stop offset="100%" stopColor="#0D1319" />
        </linearGradient>
        <linearGradient id="fsCarBody" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FFC266" />
          <stop offset="45%" stopColor="#FF9605" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
        <linearGradient id="fsGlass" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#CFE8F2" />
          <stop offset="55%" stopColor="#7FA8BC" />
          <stop offset="100%" stopColor="#4A6B7E" />
        </linearGradient>
        <linearGradient id="fsBeam" x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="#FFE3B3" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#FFE3B3" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="fsLampGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFD9A0" stopOpacity="0.8" />
          <stop offset="100%" stopColor="#FFD9A0" stopOpacity="0" />
        </radialGradient>
        <filter id="fsSoft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7" /></filter>
        <linearGradient id="fsVignette" x1="0" y1="0" x2="0" y2="1">
          <stop offset="72%" stopColor="#000000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.35" />
        </linearGradient>
      </defs>

      <rect width="360" height="220" fill="url(#fsSky)" />
      {/* stars */}
      <g fill="#F2F6F7">
        <circle cx="24" cy="18" r="1.1" opacity="0.7" /><circle cx="66" cy="34" r="0.8" opacity="0.5" />
        <circle cx="104" cy="14" r="1" opacity="0.8" /><circle cx="142" cy="40" r="0.7" opacity="0.45" />
        <circle cx="196" cy="18" r="0.9" opacity="0.6" /><circle cx="228" cy="44" r="0.7" opacity="0.4" />
        <circle cx="318" cy="16" r="1" opacity="0.7" /><circle cx="344" cy="38" r="0.8" opacity="0.5" />
        <circle cx="44" cy="56" r="0.7" opacity="0.4" /><circle cx="262" cy="12" r="0.8" opacity="0.55" />
      </g>
      {/* moon + shafts */}
      <circle cx="180" cy="40" r="42" fill="url(#fsMoonGlow)" />
      <circle cx="180" cy="40" r="15" fill="#F7E8C8" />
      <circle cx="174" cy="35" r="3" fill="#EAD9B4" opacity="0.7" />
      <circle cx="186" cy="46" r="2.2" fill="#EAD9B4" opacity="0.6" />
      <g fill="#FFB03A" opacity="0.09" filter="url(#fsSoft)">
        <path d="M238 0 L292 0 L196 150 L150 150 Z" />
        <path d="M306 0 L330 0 L248 150 L222 150 Z" />
      </g>

      {/* far skyline */}
      <g fill="#211738">
        <rect x="86" y="92" width="30" height="62" />
        <rect x="122" y="80" width="24" height="74" />
        <rect x="196" y="88" width="28" height="66" />
        <rect x="150" y="100" width="20" height="54" />
      </g>
      <g fill="#FFD9A0" opacity="0.65">
        <rect x="94" y="102" width="4" height="6" /><rect x="104" y="116" width="4" height="6" />
        <rect x="130" y="92" width="4" height="6" /><rect x="130" y="110" width="4" height="6" />
        <rect x="204" y="100" width="4" height="6" /><rect x="212" y="118" width="4" height="6" />
        <rect x="157" y="112" width="4" height="6" />
      </g>

      {/* home block (left) */}
      <g>
        <rect x="8" y="104" width="72" height="52" fill="url(#fsHomeB)" />
        <rect x="4" y="98" width="80" height="7" rx="2" fill="#1E1430" />
        <rect x="8" y="104" width="72" height="2.5" fill="#FFB03A" opacity="0.35" />
        <g fill="#FFC266">
          <rect x="18" y="114" width="10" height="13" rx="4" opacity="0.9" />
          <rect x="58" y="114" width="10" height="13" rx="4" opacity="0.55" />
        </g>
        <rect x="34" y="132" width="14" height="24" rx="6" fill="#170F28" />
        <g stroke="#5C4470" strokeWidth="1.6">
          <path d="M14 130 H74" /><path d="M20 130 V136 M32 130 V136 M44 130 V136 M56 130 V136 M68 130 V136" />
        </g>
        <rect x="24" y="82" width="42" height="16" rx="5" fill="#170F28" stroke="#FFB03A" strokeOpacity="0.45" />
        <text x="45" y="94" textAnchor="middle" fontSize="10.5" fontWeight="600" fill="#F2F6F7">البيت</text>
      </g>

      {/* campus block (right): dome + arched lit windows */}
      <g>
        <rect x="272" y="102" width="84" height="54" fill="url(#fsCampus)" />
        <rect x="268" y="96" width="92" height="7" rx="2" fill="#241736" />
        <path d="M292 96 A22 20 0 0 1 336 96 Z" fill="#3A2750" />
        <rect x="312" y="68" width="3" height="12" fill="#C9D6D9" />
        <circle cx="313.5" cy="65" r="3" fill="#FFB03A" />
        <circle cx="313.5" cy="65" r="9" fill="url(#fsLampGlow)" />
        <rect x="272" y="102" width="84" height="2.5" fill="#FFB03A" opacity="0.4" />
        <g fill="#FFC266">
          <path d="M282 126 v-10 a5 5 0 0 1 10 0 v10 Z" opacity="0.95" />
          <path d="M302 126 v-10 a5 5 0 0 1 10 0 v10 Z" opacity="0.6" />
          <path d="M322 126 v-10 a5 5 0 0 1 10 0 v10 Z" opacity="0.9" />
          <path d="M292 148 v-9 a4.5 4.5 0 0 1 9 0 v9 Z" opacity="0.5" />
          <path d="M326 148 v-9 a4.5 4.5 0 0 1 9 0 v9 Z" opacity="0.75" />
        </g>
        <path d="M306 156 v-16 a8 8 0 0 1 16 0 v16 Z" fill="#170F28" />
        <rect x="286" y="104" width="54" height="17" rx="5" fill="#170F28" stroke="#FFB03A" strokeOpacity="0.5" />
        <text x="313" y="116.5" textAnchor="middle" fontSize="11" fontWeight="600" fill="#F2F6F7">الجامعة</text>
      </g>

      {/* palms + round trees */}
      <g stroke="#2A5745" strokeWidth="3.4" fill="none" strokeLinecap="round" opacity="0.75">
        <path d="M96 112 C88 104 78 102 70 106 M96 112 C100 102 108 96 116 95 M248 120 C242 113 234 111 228 114 M248 120 C252 111 258 105 264 103" />
      </g>
      <g stroke="#1E3A2E" strokeWidth="3" fill="none" strokeLinecap="round">
        <path d="M104 156 C102 136 100 124 96 112" />
        <path d="M96 112 C86 102 74 100 64 104 M96 112 C90 100 80 94 70 94 M96 112 C98 100 106 92 116 90 M96 112 C106 104 118 102 126 106" strokeWidth="2.6" />
        <path d="M240 156 C242 140 244 130 248 120" />
        <path d="M248 120 C240 111 230 109 222 112 M248 120 C246 109 252 101 260 98 M248 120 C256 112 266 110 272 113" strokeWidth="2.4" />
      </g>
      <g>
        <circle cx="128" cy="134" r="15" fill="#23483A" />
        <circle cx="118" cy="142" r="10" fill="#2A5745" />
        <circle cx="140" cy="142" r="10" fill="#1C3D30" />
        <circle cx="124" cy="130" r="1.8" fill="#FF9605" /><circle cx="134" cy="138" r="1.8" fill="#FF9605" />
        <circle cx="216" cy="140" r="12" fill="#23483A" />
        <circle cx="207" cy="147" r="8" fill="#2A5745" />
        <circle cx="212" cy="136" r="1.6" fill="#FF9605" />
      </g>

      {/* streetlights */}
      <g>
        <path d="M158 156 V116 C158 108 164 104 172 104" stroke="#2E4250" strokeWidth="3" fill="none" strokeLinecap="round" />
        <circle cx="175" cy="105" r="16" fill="url(#fsLampGlow)" />
        <circle cx="175" cy="105" r="3.2" fill="#FFE3B3" />
        <path d="M84 156 V124 C84 117 89 113 96 113" stroke="#2E4250" strokeWidth="2.6" fill="none" strokeLinecap="round" />
        <circle cx="99" cy="114" r="13" fill="url(#fsLampGlow)" />
        <circle cx="99" cy="114" r="2.8" fill="#FFE3B3" />
      </g>

      {/* two students by the campus gate */}
      <g>
        <circle cx="300" cy="128" r="5" fill="#C68863" />
        <path d="M294 156 v-14 a6 6 0 0 1 12 0 v14 Z" fill="#2C5F6E" />
        <rect x="288" y="136" width="7" height="11" rx="3" fill="#B4552D" />
        <circle cx="322" cy="128" r="5.5" fill="#8A5A3B" />
        <path d="M316.5 128 a5.5 5.5 0 0 1 11 0 l1.5 9 h-14 Z" fill="#7A4A6E" />
        <path d="M316 156 v-13 a6 6 0 0 1 12 0 v13 Z" fill="#4A3357" />
        <path d="M327 138 C332 134 334 130 334 126" stroke="#4A3357" strokeWidth="3.4" fill="none" strokeLinecap="round" />
      </g>

      {/* road with perspective */}
      <rect x="0" y="156" width="360" height="64" fill="url(#fsRoad)" />
      <rect x="0" y="154" width="360" height="3" fill="#3A4A55" />
      <g fill="#E8DFCE" opacity="0.5">
        <rect x="6" y="176" width="26" height="3" rx="1.5" />
        <rect x="52" y="176" width="26" height="3" rx="1.5" />
        <rect x="286" y="176" width="26" height="3" rx="1.5" />
        <rect x="330" y="176" width="26" height="3" rx="1.5" />
        <rect x="16" y="206" width="40" height="4" rx="2" opacity="0.7" />
        <rect x="304" y="206" width="40" height="4" rx="2" opacity="0.7" />
      </g>
      <ellipse cx="76" cy="193" rx="72" ry="10" fill="#FFE3B3" opacity="0.18" />

      {/* headlight beam */}
      <path d="M102 175 L10 162 L6 198 L102 187 Z" fill="url(#fsBeam)" />

      {/* sedan, facing home (left) */}
      <ellipse cx="180" cy="199" rx="96" ry="8" fill="#000000" opacity="0.45" />
      <g transform="translate(-16 3)">
        <path
          d="M104 184 C102 174 108 167 120 164 L140 160 C152 143 166 134 186 133 L222 133 C240 133 254 141 264 154 L282 159 C292 162 297 168 296 177 L295 184 C295 189 291 192 285 192 L272 192 A20 20 0 0 0 232 192 L168 192 A20 20 0 0 0 128 192 L114 192 C108 192 104 189 104 184 Z"
          fill="url(#fsCarBody)"
        />
        {/* rim light along the roofline */}
        <path d="M140 160 C152 143 166 134 186 133 L222 133 C240 133 254 141 264 154" fill="none" stroke="#FFE3B3" strokeWidth="2" opacity="0.85" strokeLinecap="round" />
        {/* glasshouse */}
        <path d="M150 158 C159 145 169 139 183 138 L196 138 L196 158 Z" fill="url(#fsGlass)" />
        <path d="M202 138 L220 138 C234 138 245 144 253 154 L256 158 L202 158 Z" fill="url(#fsGlass)" />
        <path d="M158 158 L176 138 L186 138 L168 158 Z" fill="#FFFFFF" opacity="0.28" />
        <path d="M214 158 L230 140 L238 144 L224 158 Z" fill="#FFFFFF" opacity="0.2" />
        {/* driver silhouette */}
        <circle cx="184" cy="150" r="5.5" fill="#3A2A20" opacity="0.85" />
        <path d="M177 158 C178 153 190 153 191 158 Z" fill="#3A2A20" opacity="0.85" />
        {/* body detail */}
        <path d="M112 172 H288" stroke="#B45F06" strokeWidth="1.6" opacity="0.55" />
        <path d="M198 162 V188 M240 164 C246 172 248 180 247 188" stroke="#B45F06" strokeWidth="1.6" fill="none" opacity="0.6" />
        <rect x="206" y="166" width="15" height="3.6" rx="1.8" fill="#8A4A04" />
        <rect x="252" y="166" width="13" height="3.6" rx="1.8" fill="#8A4A04" />
        <path d="M104 184 L296 184 L295 188 C294 191 290 192 285 192 L272 192 A20 20 0 0 0 232 192 L168 192 A20 20 0 0 0 128 192 L114 192 C108 192 104 189 104 184 Z" fill="#9A5203" opacity="0.55" />
        {/* lights */}
        <path d="M106 170 C112 167 119 166 124 167 L122 173 C116 174 110 173 106 172 Z" fill="#FFF3D6" />
        <path d="M284 166 C290 167 294 170 295 174 L284 174 Z" fill="#E5484D" />
        <circle cx="294" cy="172" r="10" fill="#E5484D" opacity="0.18" />
        {/* mirror */}
        <path d="M146 156 l-8 -3 c-2 -1 -2 -5 1 -5 l8 1 Z" fill="#D97706" />
        {/* alloy wheels */}
        <g>
          <circle cx="148" cy="192" r="17" fill="#10151A" />
          <circle cx="148" cy="192" r="9.5" fill="#2A343C" />
          <g stroke="#C9D6D9" strokeWidth="2.6" strokeLinecap="round">
            <path d="M148 184 V200 M140 192 H156 M142.5 186.5 L153.5 197.5 M153.5 186.5 L142.5 197.5" />
          </g>
          <circle cx="148" cy="192" r="3" fill="#FF9605" />
          <circle cx="252" cy="192" r="17" fill="#10151A" />
          <circle cx="252" cy="192" r="9.5" fill="#2A343C" />
          <g stroke="#C9D6D9" strokeWidth="2.6" strokeLinecap="round">
            <path d="M252 184 V200 M244 192 H260 M246.5 186.5 L257.5 197.5 M257.5 186.5 L246.5 197.5" />
          </g>
          <circle cx="252" cy="192" r="3" fill="#FF9605" />
        </g>
      </g>
      <rect width="360" height="220" fill="url(#fsVignette)" />
    </svg>
  );
}
