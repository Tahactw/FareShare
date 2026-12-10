import LogoMark from "@/components/LogoMark";

export default function Loading() {
  return (
    <div
      className="flex min-h-[60dvh] flex-col items-center justify-center px-5 py-10"
      aria-label="بنحمّل الصفحة"
    >
      <span className="flex items-center justify-center rounded-[28px] bg-[#F2F6F7] p-4">
        <LogoMark variant="still" className="h-32 w-32" />
      </span>
      <p className="mt-1 text-sm font-semibold text-slate-500">بنجهّز رحلاتك...</p>
    </div>
  );
}
