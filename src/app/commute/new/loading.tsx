// Route-matched skeleton for /commute/new (#1254): mirrors the real
// screen geometry (px-4 pb-28 pt-6, max-w-[430px], header mb-6 px-1 with
// eyebrow + 26px heading + muted sub-lines, form space-y-6 with the 52px
// segmented control, a p-5 form card of label + 52px field rows, and the
// 52px submit CTA) so navigation shows the shape of the coming screen
// instead of the root logo fallback, with no layout jump. .fs-skeleton
// carries the token surface (dark + light) and its shimmer only runs
// under prefers-reduced-motion: no-preference (globals.css).
export default function CommuteNewLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز مشوارك الجديد…"
      className="min-h-screen bg-[var(--fs-bg)] px-4 pb-28 pt-6"
    >
      <div aria-hidden="true" className="mx-auto w-full max-w-[430px]">
        {/* Header: eyebrow, 26px heading, muted sub-lines */}
        <div className="mb-6 px-1">
          <div className="fs-skeleton h-4 w-32" />
          <div className="fs-skeleton mt-3 h-9 w-1/2" />
          <div className="fs-skeleton mt-1.5 h-5 w-full" />
          <div className="fs-skeleton mt-1 h-5 w-2/3" />
        </div>
        {/* Form: segmented control, field card, CTA */}
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-1">
            <div className="fs-skeleton h-[52px] w-full !rounded-2xl" />
            <div className="fs-skeleton h-[52px] w-full !rounded-2xl" />
          </div>
          <div className="fs-card space-y-4 rounded-[20px] p-5">
            {[0, 1, 2].map((i) => (
              <div key={i}>
                <div className="fs-skeleton h-5 w-1/3" />
                <div className="fs-skeleton mt-2 h-[52px] w-full !rounded-2xl" />
              </div>
            ))}
          </div>
          <div className="fs-skeleton h-[52px] w-full !rounded-2xl" />
        </div>
      </div>
    </main>
  );
}
