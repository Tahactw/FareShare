// Route-matched skeleton for the meetup screen (#1391): mirrors the
// real geometry (px-4 py-6 sm:px-6, max-w-2xl, top pill row mb-5,
// header mb-6, space-y-5 hero + arrival/boarding cards) so navigation
// holds the screen shape instead of flashing the root logo, then a
// second spinner shape. .fs-skeleton shimmer is reduced-motion gated
// in globals.css.
export default function MeetupLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز نقطة التجمع…"
      className="min-h-screen bg-[var(--fs-bg)] px-4 py-6 sm:px-6"
    >
      <div aria-hidden="true" className="mx-auto max-w-2xl">
        {/* Top row: back-to-lobby + chat pills (min-h-11) */}
        <div className="mb-5 flex items-center justify-between gap-3">
          <div className="fs-skeleton h-11 w-28 !rounded-full" />
          <div className="fs-skeleton h-11 w-24 !rounded-full" />
        </div>
        {/* Header: eyebrow, text-3xl title, destination/status meta */}
        <div className="mb-6">
          <div className="fs-skeleton h-5 w-36" />
          <div className="fs-skeleton mt-1 h-9 w-56" />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <div className="fs-skeleton h-5 w-40" />
            <div className="fs-skeleton h-6 w-20 !rounded-full" />
          </div>
        </div>
        <div className="space-y-5">
          {/* Meetup-point hero: icon tile, label, name, hint, CTA row */}
          <div className="rounded-3xl bg-[var(--fs-surface)] p-6 shadow-[var(--fs-shadow-elevated)] sm:p-7">
            <div className="fs-skeleton mb-5 h-12 w-12 !rounded-2xl" />
            <div className="fs-skeleton h-5 w-40" />
            <div className="fs-skeleton mt-1 h-8 w-2/3" />
            <div className="fs-skeleton mt-4 h-5 w-full" />
            <div className="fs-skeleton mt-1 h-5 w-3/4" />
            <div className="mt-5 flex flex-wrap gap-2">
              <div className="fs-skeleton h-11 w-32 !rounded-xl" />
              <div className="fs-skeleton h-11 w-44 !rounded-xl" />
            </div>
          </div>
          {/* Arrival step card: step row + min-h-16 CTA */}
          <div className="fs-card p-6 sm:p-7">
            <div className="flex items-center gap-3">
              <div className="fs-skeleton h-8 w-8 shrink-0 !rounded-full" />
              <div className="fs-skeleton h-6 w-48" />
            </div>
            <div className="fs-skeleton mt-4 h-5 w-full" />
            <div className="fs-skeleton mt-4 h-16 w-full !rounded-2xl" />
          </div>
          {/* Boarding step card */}
          <div className="rounded-[20px] bg-[var(--fs-surface)] p-6 shadow-sm sm:p-7">
            <div className="flex items-center gap-3">
              <div className="fs-skeleton h-8 w-8 shrink-0 !rounded-full" />
              <div className="fs-skeleton h-6 w-40" />
              <div className="fs-skeleton ms-auto h-6 w-24 !rounded-full" />
            </div>
            <div className="fs-skeleton mt-4 h-16 w-full !rounded-2xl" />
          </div>
        </div>
      </div>
    </main>
  );
}
