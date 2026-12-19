// Route-matched skeleton for /driver/subscription (#1254): mirrors the
// real screen geometry (max-w-[430px] flex flex-col gap-2.5 px-4 pb-28
// pt-2, eyebrow + 22px heading + muted sub-lines, plan card p-4 with
// title/price row, benefit rows, example strip, 52px CTA, guarantee
// strip, then the activation-steps card) so navigation shows the shape
// of the coming screen instead of the root logo fallback, with no
// layout jump. .fs-skeleton carries the token surface (dark + light)
// and its shimmer only runs under prefers-reduced-motion: no-preference
// (globals.css).
export default function DriverSubscriptionLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز اشتراكك…"
      className="min-h-screen bg-[var(--fs-bg)]"
    >
      <div
        aria-hidden="true"
        className="mx-auto flex w-full max-w-[430px] flex-col gap-2.5 px-4 pb-28 pt-2"
      >
        {/* Header: eyebrow, 22px heading, muted sub-lines */}
        <div className="px-1">
          <div className="fs-skeleton h-4 w-28" />
          <div className="fs-skeleton mt-1 h-7 w-3/4" />
          <div className="fs-skeleton mt-1 h-5 w-full max-w-[330px]" />
          <div className="fs-skeleton mt-1 h-5 w-2/3 max-w-[330px]" />
        </div>
        {/* Plan card: title + price block, benefits, CTA */}
        <div className="fs-card rounded-[20px] p-4 pb-6">
          <div className="flex items-center justify-between gap-3">
            <div className="fs-skeleton h-6 w-36" />
            <div className="fs-skeleton h-8 w-24 shrink-0" />
          </div>
          <div className="mt-2.5 space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-start gap-3">
                <div className="fs-skeleton h-8 w-8 shrink-0 !rounded-[10px]" />
                <div className="min-w-0 flex-1">
                  <div className="fs-skeleton h-5 w-full" />
                  <div className="fs-skeleton mt-1 h-5 w-2/3" />
                </div>
              </div>
            ))}
          </div>
          <div className="fs-skeleton mt-3 h-12 w-full !rounded-xl" />
          <div className="fs-skeleton mt-3 h-[52px] w-full !rounded-2xl" />
          <div className="fs-skeleton mt-3 h-16 w-full !rounded-xl" />
        </div>
        {/* Activation steps card */}
        <div className="fs-card rounded-[20px] p-4">
          <div className="fs-skeleton h-6 w-32" />
          <div className="mt-2.5 space-y-2.5">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-start gap-3">
                <div className="fs-skeleton h-7 w-7 shrink-0 !rounded-full" />
                <div className="min-w-0 flex-1">
                  <div className="fs-skeleton h-5 w-1/3" />
                  <div className="fs-skeleton mt-0.5 h-5 w-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
