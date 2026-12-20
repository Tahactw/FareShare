// Route-matched skeleton for /matches (#1128): mirrors the sonar screen
// geometry (px-4 pt-4, max-w-[560px], header, min-h-[450px] rounded-[24px]
// radar panel with its 340/248/156 rings and 64px centre disc, then the
// sticky 54px dock) so the radar hero holds its exact space and nothing
// jumps when trips land. No duplicate buttons/filters are drawn.
// .fs-skeleton shimmer is reduced-motion gated in globals.css.
export default function MatchesLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="بنجهّز سونار الرحلات…"
      className="flex min-h-[100dvh] flex-col px-4 pb-24 pt-4 md:pb-10"
    >
      <div aria-hidden="true" className="mx-auto flex w-full max-w-[560px] flex-1 flex-col">
        {/* Header: eyebrow, 22px heading, muted sub-line */}
        <div className="mb-4">
          <div className="fs-skeleton h-4 w-28" />
          <div className="fs-skeleton mt-1 h-7 w-44" />
          <div className="fs-skeleton mt-0.5 h-5 w-56" />
        </div>
        {/* Sonar panel: exact radar box, rings, and centre disc */}
        <div className="relative min-h-[450px] flex-1 overflow-hidden rounded-[24px] border border-[var(--fs-border)] bg-[var(--fs-surface)]">
          <span className="absolute left-1/2 top-1/2 aspect-square w-[min(340px,94%)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_srgb,var(--fs-brand)_11%,transparent)]" />
          <span className="absolute left-1/2 top-1/2 aspect-square w-[min(248px,70%)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_srgb,var(--fs-brand)_16%,transparent)]" />
          <span className="absolute left-1/2 top-1/2 aspect-square w-[min(156px,44%)] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color-mix(in_srgb,var(--fs-brand)_22%,transparent)]" />
          <span className="fs-skeleton absolute left-1/2 top-1/2 h-16 w-16 -translate-x-1/2 -translate-y-1/2 !rounded-full" />
        </div>
        {/* Floating dock silhouette (sticky 54px create bar) */}
        <div className="sticky bottom-3 mt-4">
          <div className="fs-skeleton h-[54px] w-full !rounded-2xl" />
        </div>
      </div>
    </div>
  );
}
