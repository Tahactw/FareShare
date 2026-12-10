import LogoMark from "@/components/LogoMark";

export default function Loading() {
  return (
    <div
      className="flex min-h-[60dvh] flex-col items-center justify-center px-5 py-10"
      aria-label="بنحمّل الصفحة"
    >
      <LogoMark
        variant="still"
        zoom={1.4}
        className="h-36 w-36 rounded-[28px] bg-[#F2F6F7]"
      />
      <p className="mt-1 text-sm font-semibold text-slate-500">بنجهّز رحلاتك...</p>
    </div>
  );
}
