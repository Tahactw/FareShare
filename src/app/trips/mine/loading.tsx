// Route-matched skeleton for /trips/mine (#1254): mirrors the real
// screen geometry (max-w-[430px] space-y-6 px-4 pb-28 pt-6, 44px back
// link, 24px heading + muted sub-lines, 52px filter segmented control,
// h-48 trip cards — same card height as the in-page loading state) so
// navigation shows the shape of the coming screen instead of the root
// logo fallback, with no layout jump. .fs-skeleton carries the token
// surface (dark + light) and its shimmer only runs under
// prefers-reduced-motion: no-preference (globals.css).
export default function TripsMineLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز رحلاتك…"
      className="min-h-screen bg-[var(--fs-bg)]"
    >
      <div
        aria-hidden="true"
        className="mx-auto max-w-[430px] space-y-6 px-4 pb-28 pt-6"
      >
        {/* Header: back link, 24px heading, muted sub-lines */}
        <div>
          <div className="fs-skeleton mb-2 h-11 w-32 !rounded-full" />
          <div className="fs-skeleton h-8 w-24" />
          <div className="fs-skeleton mt-1 h-5 w-full" />
          <div className="fs-skeleton mt-1 h-5 w-2/3" />
        </div>
        {/* Count line, filter segmented control, trip-card list */}
        <div className="space-y-3">
          <div className="fs-skeleton h-4 w-40" />
          <div className="fs-skeleton h-[52px] w-full !rounded-2xl" />
          <div className="fs-skeleton h-48 w-full !rounded-[20px]" />
          <div className="fs-skeleton h-48 w-full !rounded-[20px]" />
        </div>
      </div>
    </main>
  );
}
