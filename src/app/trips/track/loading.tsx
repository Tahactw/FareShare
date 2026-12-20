// Route-matched skeleton for shared trip tracking (#1391): mirrors
// the real geometry (max-w-[430px] space-y-4 px-4 pb-28 pt-6,
// eyebrow + 26px heading, two fs-card rounded-[20px] p-5 sections)
// so navigation holds the screen shape instead of flashing the root
// logo, then a single block. .fs-skeleton shimmer is reduced-motion
// gated in globals.css.
export default function TrackLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز متابعة الرحلة…"
      className="min-h-screen bg-[var(--fs-bg)]"
    >
      <div aria-hidden="true" className="mx-auto w-full max-w-[430px] space-y-4 px-4 pb-28 pt-6">
        {/* Header: eyebrow + 26px heading */}
        <div>
          <div className="fs-skeleton h-4 w-16" />
          <div className="fs-skeleton mt-1 h-9 w-44" />
        </div>
        {/* Trip card: status pill, destination, meta, driver strip */}
        <div className="fs-card rounded-[20px] p-5">
          <div className="fs-skeleton h-7 w-28 !rounded-full" />
          <div className="fs-skeleton mt-3 h-7 w-3/4" />
          <div className="fs-skeleton mt-1 h-5 w-2/3" />
          <div className="fs-skeleton mt-3 h-12 w-full !rounded-2xl" />
        </div>
        {/* Live-location card: heading, status lines, 52px map CTA */}
        <div className="fs-card rounded-[20px] p-5">
          <div className="fs-skeleton h-6 w-36" />
          <div className="fs-skeleton mt-2 h-5 w-full" />
          <div className="fs-skeleton mt-1 h-5 w-1/2" />
          <div className="fs-skeleton mt-3 h-[52px] w-full !rounded-2xl" />
        </div>
      </div>
    </main>
  );
}
