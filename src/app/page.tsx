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
    title: "سجّل ووثّق حسابك",
    text: "سجّل بـ\u2066Google\u2069 بإيميل الجامعة وأكّد اسمك وكليتك ونوعك وحسابك هيتفعّل من غير صورة بطاقة. ولو سجلت بالإيميل وكلمة السر، ارفع صورة بطاقة الجامعة وهنراجعها يدويًا عشان الشبكة تفضل طلبة بس.",
  },
  {
    Icon: MapPin,
    title: "دوّر على رحلة أو اعمل جروب",
    text: "دوّر على رحلة شغالة دلوقتي بالسونار، والانضمام أو إنشاء جروب بعد توثيق حسابك. ونشر رحلات السائق محتاج كمان اعتماد سواق وعربية واشتراك شهر مفعّل.",
  },
  {
    Icon: MessagesSquare,
    title: "اتكلموا واتقابلوا",
    text: "اتكلموا في لوبي الرحلة، اختاروا من نقاط التجمع الثابتة عند الجامعة اللي تناسبكم، واتقابلوا هناك واتحركوا مع بعض.",
  },
] as const;

const faqs = [
  {
    q: "مين يقدر يستخدم فير شير؟",
    a: "تقدر تتصفح الرحلات من غير حساب، لكن الانضمام أو بدء رحلة لطلبة جامعة هليوبوليس بس وبحساب طالب موثّق. لو سجلت بـ\u2066Google\u2069 بإيميل الجامعة (\u2066@hu.edu.eg\u2069) وأكّدت اسمك وكليتك ونوعك حسابك بيتفعّل من غير صورة بطاقة، ولو سجلت بالإيميل وكلمة السر إثبات الطالب بيتراجع يدويًا قبل ما تقدر تنضم للرحلات.",
  },
  {
    q: "بدفع إزاي؟",
    a: "في رحلات السائق: كاش مباشرة للسائق لما يوصّلك، والسعر المعروض هو سعر الكرسي اللي بيحدده السائق، وهو كل اللي بتدفعه — ما فيش أي زيادة عليك، والفلوس كلها بتروح للسائق. وفي رحلات تقسيم الطلبة مفيش سعر ثابت من المنصة: نصيب كل واحد بيتفق عليه الجروب مع المنظّم، فاتأكد من نصيبك في الشات قبل ما تتحركوا، وادفعه كاش لمنظّم الجروب عند الوصول.",
  },
  {
    q: "أقدر ألغي اشتراك السائق؟",
    a: "أيوه، بعد التفعيل تقدر تلغي في أي وقت من صفحة الاشتراك. الاشتراك بيغطي الشهر الميلادي الحالي بس (مش ٣٠ يوم من الدفع، فلو دفعت آخر الشهر بيغطي باقيه بنفس الـ٢٠٠)، وبيرجع لك يدويًا (فممكن ياخد وقت) على رقم إنستاباي اللي تكتبه (٢٠٠ × الأيام الباقية شاملة يوم الإلغاء) ÷ عدد أيام الشهر، ولو دافع عن شهر قادم مقدمًا بيرجع بالكامل. من لحظة طلب الإلغاء مش هتقدر تنزّل رحلات سائق جديدة، لكن رحلتك اللي اتنشرت خلاص بتفضل زي ما هي، والاشتراك من جديد بيفتح بعد ما الاسترداد يخلص.",
  },
  {
    q: "إزاي بيتم توثيق الطالب؟",
    a: "أسهل طريقة: سجّل بـ\u2066Google\u2069 بإيميل الجامعة وأكّد اسمك وكليتك ونوعك وحسابك هيتفعّل من غير صورة بطاقة. ولو سجلت بالإيميل وكلمة السر، هترفع صورة بطاقة الجامعة والإدارة هتراجعها يدويًا. توثيق السائق والعربية بيتراجع يدويًا في الحالتين، ونشر الرحلات محتاج طالب موثّق واعتماد سواق وعربية معتمدة واشتراك مفعّل مع بعض. بعد الموافقة السائق بيحوّل ٢٠٠ جنيه إنستاباي عن الشهر الميلادي الحالي ويرفع صورة الإيصال، وبعد تأكيد الاستلام اشتراكه بيتفعّل ويقدر ينزّل رحلات، والأجرة كلها ليه من غير أي نسبة. مفيش تجديد تلقائي، وتجديد الشهر اللي بعده بيفتح في آخر ١٠ أيام من الشهر.",
  },
  {
    q: "بنتقابل فين؟",
    a: "نقطة التجمع بيختارها منظّم الرحلة من نقاط التجمّع الثابتة عند الجامعة وبتظهر في لوبي الرحلة؛ ولو لسه ما اتحددتش، اتفقوا عليها وعلى التفاصيل الأخيرة في الشات قبل ما تتحركوا.",
  },
  {
    q: "أعمل إيه لو حصلت مشكلة في مشوار؟",
    a: "لو في خطر دلوقتي كلم النجدة ١٢٢ أو الإسعاف ١٢٣ على طول، ومتستناش فورم. من صفحة الأمان والمساعدة تقدر تبعت بلاغ عن أي مشكلة أو تطلب حذف أو تصدير بياناتك. البلاغ لازم يتبعت وانت مسجل دخول عشان يتربط بحسابك، وتفاصيله من ١٠ لـ٢٠٠٠ حرف، والحد ٥ بلاغات في ٢٤ ساعة لكل حساب. بلاغك بيظهر لإدارة المنصة بس، وكل بلاغ بيتراجع يدويًا ومفيش إجراء تلقائي بمجرد الإرسال ولا صفحة لمتابعة حالته، وطلب حذف أو تصدير البيانات بيتنفذ يدويًا بعد المراجعة فمش بيتنفذ فورًا.",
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
        <span className="inline-flex items-center gap-2 rounded-full border border-[rgba(52,211,153,0.35)] bg-[var(--fs-success-bg)] px-3 py-1 text-[12px] font-bold text-[var(--fs-success-text)]">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#34D399] opacity-70 motion-reduce:animate-none" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[#34D399]" />
          </span>
          الانضمام والرحلات لطلبة جامعة هليوبوليس بس
        </span>
        <h1 id="landing-hero-heading" className="mt-2.5 text-right text-[27px] font-bold leading-[1.22] text-[var(--fs-text)]">
          مروّح من الجامعة؟ طريقك أسهل مع طلبة زيك.
        </h1>
        <p className="mt-2 max-w-[36ch] text-right text-[14px] leading-[1.55] text-[var(--fs-text-muted)]">
          اتجمّع مع طلبة رايحين نفس منطقتك واقسموا المشوار باتفاق الجروب، أو اركب مع سائق طالب موثّق يدويًا بسعر كرسي بيحدده السائق وكاش لما توصل.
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
                <BadgeCheck className="h-4 w-4 shrink-0 text-[#34D399]" strokeWidth={2.2} aria-hidden="true" />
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
            <span aria-hidden="true" className="flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-full border-2 border-dashed border-[rgba(52,211,153,0.6)] px-2 text-[12.5px] font-bold text-[var(--fs-success-text)]">
              + مكانك
            </span>
            <span aria-hidden="true" className="shrink-0 whitespace-nowrap text-[12.5px] font-bold text-[var(--fs-success-text)]">
              فاضل مكان واحد
            </span>
          </div>
        </div>
        <LandingCtas />
        <p className="mt-2 flex justify-center px-1 text-center">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[11.5px] font-medium leading-5 text-[var(--fs-text-subtle)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--fs-success-text)]" strokeWidth={2} aria-hidden="true" />
            الانضمام للموثّقين بس • مستنداتك مش بتظهر للطلبة التانيين
          </span>
        </p>
      </section>

      <Reveal>
      <section className="mt-5" aria-labelledby="how-it-helps">
        <p className="fs-section-eyebrow">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="fs-a-section-title mt-1.5">
          فير شير بيوفّر عليك إزاي؟
        </h2>
        <p className="fs-subtitle mt-2 !text-sm">
          سواء معاك عربية أو بتدور على توصيلة مريحة، تقسيم المشوار ممكن يقلّل تكلفته على الكل.
        </p>

        <div className="fs-stagger mt-4 grid gap-3.5 md:grid-cols-2">
          <article className="fs-a-card p-3.5">
            <div className="flex items-center gap-3">
              <span className="fs-icon-tile">
                <Users className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
              </span>
              <h3 className="fs-a-card-title">اتجمّع مع طلبة على خطك</h3>
            </div>
            <p className="fs-a-body mt-2.5">
              اختار منطقتك، ادخل جروب طلبة رايحين نفس الاتجاه، واتفقوا في
              الشات على نقطة التجمع والميعاد.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="fs-trust-chip">جروبات تجمّع على خطك</span>
              <span className="fs-trust-chip">نقاط تجمع عند الجامعة</span>
            </div>
          </article>

          <article className="fs-a-card p-4">
            <div className="flex items-center gap-3">
              <span className="fs-icon-tile fs-icon-tile-teal">
                <Car className="h-6 w-6" strokeWidth={2} aria-hidden="true" />
              </span>
              <h3 className="fs-a-card-title">سوق واكسب</h3>
            </div>
            <p className="fs-a-body mt-2.5">
              لو معاك عربية وراجع من الجامعة أصلًا، بعد توثيق حسابك واعتماد عربيتك يدويًا وتأكيد استلام اشتراك الشهر، انشر الكراسي الفاضية والأجرة كلها ليك كاش — من غير أي نسبة للمنصة.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="fs-trust-chip fs-a-chip-teal">اشتراك ٢٠٠ ج/شهر ميلادي • ٠٪ عمولة</span>
              <span className="fs-trust-chip">من غير تجديد تلقائي</span>
              <span className="fs-trust-chip">ساعد في تغطية مصاريف البنزين</span>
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
                  <Icon className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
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
      <section className="fs-a-card mt-10 p-5 text-center sm:p-6" aria-labelledby="landing-safety-heading">
        <p className="flex items-center justify-center gap-1.5 text-[13px] font-semibold text-[#9BAEB3]">
          <ShieldCheck className="h-[18px] w-[18px] text-[#34D399]" strokeWidth={2} aria-hidden="true" />
          أمانك أولويتنا
        </p>
        <h2 id="landing-safety-heading" className="fs-a-section-title mt-2">مجتمع صغير وآمن من صحابك</h2>
        <p className="fs-subtitle mx-auto mt-2 max-w-md !text-sm">
          التسجيل بـGoogle بإيميل الجامعة مع تأكيد الاسم والكلية والنوع بيتفعّل من غير صورة بطاقة، أو بالإيميل وكلمة السر مع رفع إثبات طالب للمراجعة اليدوية، ونقطة التجمّع لما تتحدد والمقاعد باينة في لوبي الرحلة قبل ما تتفق على أي مشوار، وسعر كرسي السائق معروض من الأول أما نصيب تقسيم الطلبة فبيتفق عليه الجروب في الشات.
        </p>
        <div className="mx-auto mt-5 grid max-w-md gap-3 text-start">
          <div className="flex items-center gap-3 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 text-start">
            <span className="fs-icon-tile !h-11 !w-11 !rounded-[14px]">
              <AtSign className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
            </span>
            <div><p className="text-[15px] font-semibold text-[#F2F6F7]">توثيق طالب إجباري</p><p className="mt-0.5 text-[13px] leading-6 text-[#9BAEB3]">Google بإيميل الجامعة مع تأكيد الاسم والكلية والنوع، أو بطاقة جامعة بتتراجع يدويًا — والانضمام للرحلات مقتصر على طلبة الجامعة الموثّقين (التصفح من غير حساب متاح)</p></div>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-[var(--fs-border)] bg-[var(--fs-surface-alt)] p-3.5 text-start">
            <span className="fs-icon-tile fs-icon-tile-teal !h-11 !w-11 !rounded-[14px]">
              <BadgeCheck className="h-5 w-5" strokeWidth={2} aria-hidden="true" />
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
          إجابات سريعة عن استخدام فير شير في جامعة هليوبوليس، ولو سؤالك مش هنا روح <Link href="/safety" className="font-bold text-[var(--fs-brand-text)] underline">صفحة الأمان والمساعدة</Link>.
        </p>
        <FaqList faqs={faqs} />
      </section>
      </Reveal>

      <Footer />
    </main>
  );
}
