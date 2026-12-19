// Route-matched skeleton for /profile (#1254): mirrors the real screen
// geometry (max-w-[430px] px-5 pb-28 pt-6, 26px heading with mb-5,
// identity card p-5 with 68px avatar tile + name/faculty/chip rows and
// divided contact rows, then a settings card of 56px rows) so navigation
// shows the shape of the coming screen instead of the root logo
// fallback, with no layout jump. .fs-skeleton carries the token surface
// (dark + light) and its shimmer only runs under
// prefers-reduced-motion: no-preference (globals.css).
export default function ProfileLoading() {
  return (
    <main
      role="status"
      aria-live="polite"
      aria-label="بنجهّز حسابك…"
      className="min-h-screen bg-[var(--fs-bg)]"
    >
      <div aria-hidden="true" className="mx-auto max-w-[430px] px-5 pb-28 pt-6">
        {/* 26px heading */}
        <div className="fs-skeleton mb-5 h-9 w-24" />
        {/* Identity card: avatar tile, name, faculty, status chips */}
        <div className="fs-card mb-4 rounded-[20px] p-5">
          <div className="flex items-center gap-4">
            <div className="fs-skeleton h-[68px] w-[68px] shrink-0 !rounded-2xl" />
            <div className="min-w-0 flex-1">
              <div className="fs-skeleton h-6 w-1/2" />
              <div className="fs-skeleton mt-1 h-5 w-2/3" />
              <div className="mt-2.5 flex gap-1.5">
                <div className="fs-skeleton h-6 w-20 !rounded-full" />
                <div className="fs-skeleton h-6 w-20 !rounded-full" />
              </div>
            </div>
          </div>
          {/* Contact rows: 40px icon tile + label/value lines */}
          <div className="mt-5 space-y-1 border-t border-[var(--fs-border-subtle)] pt-2">
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center gap-3 py-3.5">
                <div className="fs-skeleton h-10 w-10 shrink-0 !rounded-xl" />
                <div className="min-w-0 flex-1">
                  <div className="fs-skeleton h-4 w-1/3" />
                  <div className="fs-skeleton mt-1 h-5 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
        {/* Settings card: 56px rows */}
        <div className="fs-card rounded-[20px] p-5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex min-h-[56px] items-center gap-3 py-2">
              <div className="fs-skeleton h-10 w-10 shrink-0 !rounded-xl" />
              <div className="fs-skeleton h-5 w-1/2" />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
