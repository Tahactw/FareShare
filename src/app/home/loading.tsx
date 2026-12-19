// Route-matched skeleton for /home (#1128): mirrors HomeClient geometry
// (max-w-[560px] px-4 pt-4, top row, hero, 1.3fr/1fr CTA grid, cards) so
// navigation shows the shape of the coming screen instead of the root
// logo fallback, with no layout jump. .fs-skeleton carries the token
// surface (dark + light) and its shimmer only runs under
// prefers-reduced-motion: no-preference (globals.css), so reduced-motion
// users get static placeholders.
export default function HomeLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز الصفحة الرئيسية…"
      className="mx-auto flex w-full max-w-[560px] flex-col space-y-3 px-4 pb-24 pt-4 md:pb-10"
    >
      <div aria-hidden="true" className="flex flex-col space-y-3">
        {/* Top row: back link + create-trip pill (min-h-[44px]) */}
        <div className="flex items-center justify-between">
          <div className="fs-skeleton h-11 w-24 !rounded-full" />
          <div className="fs-skeleton h-11 w-28 !rounded-full" />
        </div>
        {/* Hero: eyebrow, 24px heading, muted sub-line */}
        <div className="flex flex-col">
          <div className="fs-skeleton h-4 w-32" />
          <div className="fs-skeleton mt-2 h-8 w-3/4" />
          <div className="fs-skeleton mt-1.5 h-5 w-full" />
          <div className="fs-skeleton mt-1 h-5 w-2/3" />
        </div>
        {/* CTA row: same 1.3fr/1fr grid + gap as the action cards */}
        <div className="mt-1 grid grid-cols-[1.3fr_1fr] items-stretch gap-3">
          <div className="fs-skeleton h-[124px] w-full !rounded-[20px]" />
          <div className="fs-skeleton h-[124px] w-full !rounded-[20px]" />
        </div>
        {/* Driver card + trip card list silhouettes */}
        <div className="fs-skeleton h-[76px] w-full !rounded-[20px]" />
        <div className="fs-skeleton h-24 w-full !rounded-[20px]" />
        <div className="fs-skeleton h-24 w-full !rounded-[20px]" />
      </div>
    </main>
  );
}
