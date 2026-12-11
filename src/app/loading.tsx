import Logo from "@/components/Logo";

export default function Loading() {
  return (
    <div
      role="status"
      className="flex min-h-[60svh] flex-col items-center justify-center px-5 py-10"
    >
      <Logo className="h-36 w-36" />
      <p className="mt-1 text-sm font-semibold text-[#9BAEB3]">بنجهّز رحلاتك...</p>
    </div>
  );
}
