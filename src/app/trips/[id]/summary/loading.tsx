// Route-matched skeleton for the trip summary (#1391): mirrors the
// real geometry (max-w-4xl space-y-5 px-4 py-6 sm:py-10, back link,
// text-2xl/3xl title, muted sub-line, fs-card p-5 sm:p-6 sections
// with participant rows) so navigation holds the screen shape
// instead of flashing the root logo, then a text-only card.
// .fs-skeleton shimmer is reduced-motion gated in globals.css.
export default function SummaryLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز ملخص المشوار…"
      className="min-h-screen bg-[var(--fs-bg)]"
    >
      <div aria-hidden="true" className="mx-auto max-w-4xl space-y-5 px-4 py-6 sm:py-10">
        {/* Header: back link (min-h-[44px]), title, sub-line */}
        <div>
          <div className="fs-skeleton h-11 w-28 !rounded-full" />
          <div className="fs-skeleton mt-3 h-9 w-44" />
          <div className="fs-skeleton mt-1 h-5 w-full max-w-xl" />
          <div className="fs-skeleton mt-1 h-5 w-2/3 max-w-xl" />
        </div>
        {/* Account-type card: title/time row, strip, participant rows */}
        <div className="fs-card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="fs-skeleton h-5 w-24" />
              <div className="fs-skeleton mt-1 h-7 w-36" />
            </div>
            <div>
              <div className="fs-skeleton h-4 w-20" />
              <div className="fs-skeleton mt-1 h-5 w-32" />
            </div>
          </div>
          <div className="fs-skeleton mt-5 h-14 w-full !rounded-2xl" />
          <div className="mt-5 divide-y divide-[var(--fs-border-subtle)]">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center justify-between gap-3 py-4">
                <div className="fs-skeleton h-5 w-32" />
                <div className="fs-skeleton h-5 w-20" />
              </div>
            ))}
          </div>
        </div>
        {/* Settlements card silhouette */}
        <div className="fs-card p-5 sm:p-6">
          <div className="fs-skeleton h-7 w-40" />
          <div className="fs-skeleton mt-4 h-5 w-full" />
          <div className="fs-skeleton mt-1 h-5 w-3/4" />
          <div className="fs-skeleton mt-4 h-[52px] w-full !rounded-2xl" />
        </div>
      </div>
    </main>
  );
}
