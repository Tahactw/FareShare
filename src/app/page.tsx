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
} from "lucide-react";
import LandingCtas from "@/components/LandingCtas";
import Reveal from "@/components/Reveal";
import FaqList from "@/components/FaqList";

const steps = [
  {
    Icon: UserCheck,
    title: "سجّل بإيميل الجامعة",
    text: "أو ارفع بطاقة الطالب وهنراجعها يدويًا.",
  },
  {
    Icon: MapPin,
    title: "دوّر في البحث",
    text: "شوف الرحلات الطالعة دلوقتي وانضم للي على خطك.",
  },
  {
    Icon: MessagesSquare,
    title: "اتقابلوا واتحركوا",
    text: "اتفقوا في شات الجروب على نقطة التجمع، والدفع كاش.",
  },
] as const;

const faqs = [
  {
    q: "مين يقدر يستخدم فير شير؟",
    a: "طلبة جامعة هليوبوليس الموثّقين بس — بإيميل الجامعة (\u2066@hu.edu.eg\u2069) أو بطاقة طالب بتتراجع يدويًا. التصفح من غير حساب متاح.",
  },
  {
    q: "بدفع إزاي؟",
    a: "كاش عند الوصول. في رحلة السائق السعر المعروض هو اللي بتدفعه، وكله بيروح للسائق. وفي جروب الطلبة نصيبك بيتفق عليه الجروب في الشات قبل ما تتحركوا.",
  },
  {
    q: "السائق بيدفع عمولة؟",
    a: "لأ، ٠٪ عمولة والأجرة كلها ليه كاش. اشتراك ثابت ٢٠٠ ج/شهر ميلادي، من غير تجديد تلقائي، ويقدر يلغي في أي وقت والباقي بيرجع له.",
  },
  {
    q: "بنتقابل فين؟",
    a: "نقطة التجمع باينة في لوبي الرحلة، واتفقوا على التفاصيل الأخيرة في الشات.",
  },
  {
    q: "أعمل إيه لو حصلت مشكلة؟",
    a: "في خطر دلوقتي كلم النجدة ١٢٢ أو الإسعاف ١٢٣. وغير كده ابعت بلاغ من صفحة الأمان والمساعدة وهنراجعه يدويًا.",
  },
] as const;


export const metadata: Metadata = {
  title: "فير شير | مشاوير طلبة جامعة هليوبوليس",
  description:
    "اتجمّع مع طلبة جامعة هليوبوليس رايحين نفس منطقتك في غرفة واحدة، أو اركب مع سائق طالب موثّق يدويًا من إدارة المنصة — واقسموا تكلفة المشوار.",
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
          "مشاوير طلبة جامعة هليوبوليس: تجمّع واقسموا المشوار، أو اركب مع سائق طالب موثّق يدويًا من إدارة المنصة.",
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
    <main aria-labelledby="landing-hero-heading" className="mx-auto w-full max-w-[560px] px-4 pb-24 pt-1.5 md:pb-12">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <section className="relative pt-1" aria-labelledby="landing-hero-heading">
        {/* No Heliopolis pill below the header (#1000): the header brand
            is the single identity mark, and student-only eligibility is
            stated in the hero preview, security line, and FAQ below. */}
        <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[var(--fs-orange-soft)] px-3 py-1 text-[12px] font-bold text-[var(--fs-brand-text)]">
          <MapPin className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
          جامعة هليوبوليس ← البيت
        </p>
        <h1 id="landing-hero-heading" className="mt-2.5 text-right text-[28px] font-bold leading-[1.22] text-[var(--fs-text)]">
          مروّح البيت؟ طريقك أسهل مع زمايلك.
        </h1>
        <p className="mt-2 max-w-[36ch] text-right text-[14px] leading-[1.55] text-[var(--fs-text-muted)]">
          اتجمّع مع طلبة رايحين نفس منطقتك واقسموا المشوار، أو اركب مع سائق طالب موثّق وكاش لما توصل.
        </p>
        {/* Live trip preview (Gemini strong redesign): one concrete trip,
            no repeated route line or trust badges. */}
        <div className="fs-card mt-2.5 rounded-[20px] p-2.5">
          <div className="flex items-start justify-between gap-3">
            <p className="min-w-0">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fs-text-muted)]">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--fs-brand-text)]" strokeWidth={2.2} aria-hidden="true" />
                مثال توضيحي — من جامعة هليوبوليس إلى
              </span>
              <span className="mt-0.5 block whitespace-nowrap text-[15px] font-bold leading-snug text-[var(--fs-text)]">
                مدينة نصر — الحي السابع
              </span>
            </p>
            <span className="shrink-0 rounded-full bg-[var(--fs-orange-soft)] px-2.5 py-1 text-[12px] font-bold text-[var(--fs-brand-text)]">
              ٣٥ ج للكرسي كاش
            </span>
          </div>
          <div className="mt-2 flex items-center gap-3 rounded-2xl bg-[var(--fs-surface-2)] px-3 py-1.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--fs-orange-soft)] text-[15px] font-bold text-[var(--fs-brand-text)] ring-2 ring-[var(--fs-brand)]">ك</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 text-[14px] font-bold text-[var(--fs-text)]">
                كريم سامح
                <BadgeCheck className="h-4 w-4 shrink-0 text-[var(--fs-accent-text)]" strokeWidth={2.2} aria-hidden="true" />
                <span className="rounded-full bg-[var(--fs-success-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--fs-success-text)]">سائق موثّق</span>
              </span>
              <span className="mt-0.5 block truncate text-[12.5px] text-[var(--fs-text-muted)]">
                هيونداي إلنترا فضي • تتبع مباشر لما السائق يفعّله
              </span>
            </span>
          </div>
          {/* Seat map spread across the full card width (#1001, Uber ride
              card reference): driver orange-ringed like the driver-row
              avatar above, passengers neutral, free seat emerald dashed,
              remaining count at the far end — no dead space in between. */}
          <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-[var(--fs-border-subtle)] pb-1 pt-2" role="img" aria-label="مثال: سائق وراكبين ومكان واحد فاضي">
            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fs-orange-soft)] text-[13px] font-bold text-[var(--fs-brand-text)] ring-2 ring-[var(--fs-brand)]" aria-hidden="true">
              ك
              <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--fs-brand)] px-1.5 py-px text-[9px] font-black leading-3 text-[var(--fs-on-brand)]">سائق</span>
            </span>
            {["م", "س"].map((initial) => (
              <span key={initial} aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fs-surface-2)] text-[13px] font-bold text-[var(--fs-text)] ring-1 ring-[var(--fs-border-strong)]">
                {initial}
              </span>
            ))}
            <span aria-hidden="true" className="flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-full border-2 border-dashed border-[color-mix(in_srgb,var(--fs-accent-text)_60%,transparent)] px-2 text-[12.5px] font-bold text-[var(--fs-success-text)]">
              + مكانك
            </span>
            <span aria-hidden="true" className="shrink-0 whitespace-nowrap text-[12.5px] font-bold text-[var(--fs-success-text)]">
              فاضل مكان واحد
            </span>
          </div>
        </div>
        <LandingCtas />
        <p className="mt-2 flex justify-center px-1 text-center">
          <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-[10.5px] font-medium leading-5 text-[var(--fs-text-subtle)] min-[480px]:text-[11.5px]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--fs-success-text)]" strokeWidth={2} aria-hidden="true" />
            <span>إيميل <bdi dir="ltr">@hu.edu.eg</bdi> فقط • رقم موبايلك ومستنداتك مش بيظهروا لحد</span>
          </span>
        </p>
      </section>

      <Reveal>
      <section className="mt-5" aria-labelledby="how-it-helps">
        <p className="fs-section-eyebrow">ليه فير شير؟</p>
        <h2 id="how-it-helps" className="fs-a-section-title mt-1.5">
          ركوب أسرع، وسواق بيغطي بنزينه
        </h2>
        <p className="fs-subtitle mt-2 !text-sm">
          طريقتين على خطك من الجامعة للبيت.
        </p>

        <div className="fs-stagger mt-4 grid gap-3.5 md:grid-cols-2">
          <article className="fs-a-card p-3.5">
            <div className="flex items-center gap-3">
              <span className="fs-icon-tile">
                <Users className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
              </span>
              <h3 className="fs-a-card-title">اتجمّع مع زمايلك</h3>
            </div>
            <p className="fs-a-body mt-2.5">
ادخل جروب طلبة رايحين نفس الاتجاه، واتفقوا في الشات واطلبوا عربيتكم سوا.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="fs-trust-chip">خطوة واحدة واتجمعتوا</span>
              <span className="fs-trust-chip">نقاط تجمع عند الجامعة</span>
            </div>
          </article>

          <article className="fs-a-card p-4">
            <div className="flex items-center gap-3">
              <span className="fs-icon-tile fs-icon-tile-teal">
                <Car className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
              </span>
              <h3 className="fs-a-card-title">عندك عربية؟ غطّي بنزينك</h3>
            </div>
            <p className="fs-a-body mt-2.5">
              انشر الكراسي الفاضية في رحلة رجوعك، والأجرة كلها ليك كاش.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="fs-trust-chip fs-a-chip-teal">٠٪ عمولة • ١٠٠٪ كاش ليك • اشتراك ٢٠٠ ج/شهر</span>
              <span className="fs-trust-chip">من غير تجديد تلقائي</span>
              <span className="fs-trust-chip">سائق موثّق يدويًا</span>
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
          ٣ خطوات وتبقى جاهز.
        </p>
        <div className="fs-stagger mt-5 grid gap-3.5 md:grid-cols-3">
          {steps.map(({ Icon, title, text }, i) => (
            <article
              key={title}
              className="fs-a-card p-4"
            >
              <div className="flex items-center gap-3">
                <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
                  <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
                </span>
                <span className="rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] px-3 py-1 text-xs font-semibold text-[var(--fs-text-muted)]">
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
      <section className="fs-a-card mt-10 p-5 text-center sm:p-6" aria-labelledby="landing-safety-heading">
        <p className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[var(--fs-text-muted)]">
          <ShieldCheck className="h-[18px] w-[18px] text-[var(--fs-accent-text)]" strokeWidth={2} aria-hidden="true" />
          أمانك أولويتنا
        </p>
        <h2 id="landing-safety-heading" className="fs-a-section-title mt-2">مجتمع موثّق من زمايلك</h2>
        <p className="fs-subtitle mx-auto mt-2 max-w-md !text-sm">طلبة موثّقين بس، ورقم موبايلك ومستنداتك مش بيظهروا لحد.</p>
        <div className="mx-auto mt-5 grid max-w-md gap-3 text-start">
          <div className="flex items-center gap-3 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 text-start">
            <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
              <AtSign className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </span>
            <div><p className="text-[15px] font-semibold text-[var(--fs-text)]">طالب موثّق</p><p className="mt-0.5 text-[13px] leading-6 text-[var(--fs-text-muted)]">إيميل الجامعة أو بطاقة طالب بتتراجع يدويًا</p></div>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 text-start">
            <span className="fs-icon-tile fs-icon-tile-teal !h-11 !w-11 !rounded-[14px]">
              <BadgeCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </span>
            <div><p className="text-[15px] font-semibold text-[var(--fs-text)]">سائق موثّق يدويًا</p><p className="mt-0.5 text-[13px] leading-6 text-[var(--fs-text-muted)]">رخصته وعربيته بيتراجعوا قبل أول رحلة، وتتبع مباشر في رحلته</p></div>
          </div>
        </div>
      </section>
      </Reveal>

      <Reveal>
      <section className="mt-10" aria-labelledby="faq-title">
        <p className="fs-section-eyebrow text-center">قبل ما تبدأ</p>
        <h2 id="faq-title" className="fs-a-section-title mt-1.5 text-center">أسئلة شائعة</h2>
        <p className="fs-subtitle mt-2 text-center !text-sm">
          سؤالك مش هنا؟ روح <Link href="/safety" className="font-bold text-[var(--fs-brand-text)] underline">صفحة الأمان والمساعدة</Link>.
        </p>
        <FaqList faqs={faqs} />
      </section>
      </Reveal>

      <Footer />
    </main>
  );
}
