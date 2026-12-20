// Route-matched skeleton for /driver/vehicles (#1391): mirrors the
// real geometry (max-w-[430px] flex flex-col gap-6 px-4 pb-28 pt-6,
// eyebrow + 26px heading + muted sub-lines, then the h-36/h-44/h-28
// card stack the screen itself shows while loading) so navigation
// holds the screen shape instead of flashing the root logo.
// .fs-skeleton shimmer is reduced-motion gated in globals.css.
export default function DriverVehiclesLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز بيانات عربيتك…"
      className="min-h-screen bg-[var(--fs-bg)]"
    >
      <div
        aria-hidden="true"
        className="mx-auto flex max-w-[430px] flex-col gap-6 px-4 pb-28 pt-6"
      >
        {/* Header: eyebrow, 26px heading, muted sub-lines */}
        <div className="px-1">
          <div className="fs-skeleton h-4 w-32" />
          <div className="fs-skeleton mt-3 h-9 w-48" />
          <div className="fs-skeleton mt-1.5 h-5 w-full max-w-[320px]" />
          <div className="fs-skeleton mt-1 h-5 w-4/5 max-w-[320px]" />
          <div className="fs-skeleton mt-1 h-5 w-3/5 max-w-[320px]" />
        </div>
        {/* Same card stack as the screen's internal loading state */}
        <div className="space-y-3">
          <div className="fs-skeleton h-36 w-full !rounded-[20px]" />
          <div className="fs-skeleton h-44 w-full !rounded-[20px]" />
          <div className="fs-skeleton h-28 w-full !rounded-[20px]" />
        </div>
      </div>
    </main>
  );
}
