import Link from "next/link";

export default function LandingPage() {
  return (
    <div className="px-5 pb-8 pt-7">
      <section className="relative overflow-hidden rounded-[2rem] bg-slate-950 px-6 py-8 text-white shadow-lg">
        <div
          aria-hidden="true"
          className="absolute -left-12 -top-12 h-40 w-40 rounded-full bg-sky-400/25 blur-2xl"
        />
        <div className="relative">
          <span className="inline-flex rounded-full bg-white/10 px-3 py-1.5 text-xs font-bold text-sky-200">
            مشوار الجامعة بقى علينا كلنا 🚗
          </span>
          <h1 className="mt-5 text-4xl font-black leading-[1.35] tracking-tight">
            متدفعش تمن المشوار لوحدك
          </h1>
          <p className="mt-4 text-base leading-8 text-slate-200">
            روّح وارجع مع طلبة هليوبوليس اللي رايحين نفس الاتجاه. اقسموا
            التكلفة، وفلوسك تفضل في جيبك.
          </p>

          <div className="mt-7 grid gap-3">
            <Link
              href="/auth"
              className="tap flex items-center justify-center rounded-2xl bg-sky-400 px-5 py-3 text-base font-extrabold text-slate-950 transition hover:bg-sky-300"
            >
              اعمل حساب وابدأ
            </Link>
            <Link
              href="/home"
              className="tap flex items-center justify-center rounded-2xl border border-white/20 bg-white/10 px-5 py-3 text-base font-bold text-white transition hover:bg-white/15"
            >
              شوف الرحلات الأول
            </Link>
          </div>
        </div>
      </section>

      <section className="mt-8" aria-labelledby="how-it-helps">
        <p className="text-sm font-bold text-sky-700">مشوار واحد، فايدة للطرفين</p>
        <h2 id="how-it-helps" className="mt-1 text-2xl font-black">
          فير شير بيوفّر عليك إزاي؟
        </h2>

        <div className="mt-4 space-y-3">
          <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-4">
              <span
                aria-hidden="true"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-100 text-2xl"
              >
                🙋
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-extrabold">اركب واقسّم</h3>
                  <span
                    dir="ltr"
                    className="rounded-full bg-sky-50 px-2 py-1 text-[10px] font-bold text-sky-700"
                  >
                    Ride &amp; Split
                  </span>
                </div>
                <p className="mt-2 text-sm leading-7 text-slate-600">
                  اختار منطقتك، شوف رحلات طلبة على خطك، واحجز كرسي. السعر واضح
                  قبل ما تركب وكل واحد بيدفع نصيبه بس.
                </p>
              </div>
            </div>
          </article>

          <article className="rounded-3xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex items-start gap-4">
              <span
                aria-hidden="true"
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-100 text-2xl"
              >
                🚙
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-lg font-extrabold">اسوق واكسب</h3>
                  <span
                    dir="ltr"
                    className="rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-bold text-emerald-700"
                  >
                    Drive &amp; Earn
                  </span>
                </div>
                <p className="mt-2 text-sm leading-7 text-slate-600">
                  لو معاك عربية ونازل الجامعة أصلًا، اعرض الكراسي الفاضية.
                  الطلبة يشاركوك تكلفة الطريق وإنت تستفيد من مشوارك.
                </p>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section className="mt-6 rounded-3xl bg-sky-50 p-5 text-center">
        <p className="font-extrabold text-sky-950">مجتمع صغير وآمن من صحابك</p>
        <p className="mt-2 text-sm leading-7 text-sky-800">
          الحساب بإيميل الجامعة، ونقطة التجمّع والتكلفة والمقاعد باينة قبل ما
          تتفق على أي مشوار.
        </p>
      </section>
    </div>
  );
}
