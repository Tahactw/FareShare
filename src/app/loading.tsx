export default function Loading() {
  return (
    <div className="px-5 py-8 md:px-8" aria-label="بنحمّل الصفحة">
      <div className="animate-pulse space-y-5">
        <div className="space-y-3">
          <div className="h-4 w-28 rounded bg-slate-200" />
          <div className="h-8 w-2/3 rounded-xl bg-slate-200" />
          <div className="h-4 w-1/2 rounded bg-slate-100" />
        </div>
        <div className="h-36 rounded-3xl bg-slate-100" />
        <div className="h-36 rounded-3xl bg-slate-100" />
        <div className="h-12 rounded-2xl bg-slate-200" />
      </div>
    </div>
  );
}
