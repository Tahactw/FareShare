// Route-matched skeleton for the trip lobby (#1128): mirrors the lobby
// geometry (px-4 pt-1.5, max-w-[560px] space-y-2, rounded-[20px] header
// card with title rows, seat/roster rows, chat bubbles, and the 44px
// chat input row) so navigation holds the screen shape with no jump.
// .fs-skeleton shimmer is reduced-motion gated in globals.css.
export default function LobbyLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز لوبي الرحلة…"
      className="bg-[var(--fs-bg)] px-4 pb-28 pt-1.5"
    >
      <div aria-hidden="true" className="mx-auto w-full max-w-[560px] space-y-2">
        {/* Header card: pill row, 19px title, muted route line */}
        <div className="rounded-[20px] border border-[var(--fs-border)] bg-[var(--fs-surface)] px-4 pb-3 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="fs-skeleton h-11 w-24 !rounded-full" />
            <div className="fs-skeleton h-8 w-20 !rounded-full" />
          </div>
          <div className="fs-skeleton mt-1.5 h-6 w-2/3" />
          <div className="fs-skeleton mt-0.5 h-5 w-1/2" />
        </div>
        {/* Seat / roster rows */}
        <div className="rounded-[20px] border border-[var(--fs-border)] bg-[var(--fs-surface)] px-4 py-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 py-1.5">
              <div className="fs-skeleton h-12 w-12 shrink-0 !rounded-full" />
              <div className="min-w-0 flex-1">
                <div className="fs-skeleton h-4 w-1/2" />
                <div className="fs-skeleton mt-1 h-3.5 w-1/3" />
              </div>
              <div className="fs-skeleton h-8 w-16 shrink-0 !rounded-full" />
            </div>
          ))}
        </div>
        {/* Chat bubbles */}
        <div className="space-y-2 px-1 pt-2">
          <div className="fs-skeleton h-10 w-3/5 !rounded-2xl" />
          <div className="fs-skeleton ms-auto h-10 w-2/5 !rounded-2xl" />
          <div className="fs-skeleton h-10 w-1/2 !rounded-2xl" />
        </div>
        {/* Chat input silhouette: 44px input + send pill */}
        <div className="flex items-center gap-2 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] p-1">
          <div className="fs-skeleton h-11 min-w-0 flex-1 !rounded-xl" />
          <div className="fs-skeleton h-11 w-20 shrink-0 !rounded-xl" />
        </div>
      </div>
    </main>
  );
}
