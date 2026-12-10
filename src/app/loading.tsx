
export default function Loading() {
  return (
    <div
      className="flex min-h-[60dvh] flex-col items-center justify-center px-5 py-10"
      aria-label="بنحمّل الصفحة"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/logo.svg" alt="" className="h-36 w-36 rounded-[28px]" />
      <p className="mt-1 text-sm font-semibold text-slate-500">بنجهّز رحلاتك...</p>
    </div>
  );
}
