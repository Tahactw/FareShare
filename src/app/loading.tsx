import Logo from "@/components/Logo";

export default function Loading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="جاري التحميل"
      className="flex min-h-[60svh] flex-col items-center justify-center px-5 py-10"
    >
      <div aria-hidden="true">
        <Logo className="h-36 w-36" />
      </div>
      {/* Root loading fallback serves every route (auth, admin, safety…),
          not only trips — keep the copy route-neutral. */}
      <p className="mt-1 text-sm font-semibold text-[var(--fs-text-muted)]">بنجهّز الصفحة…</p>
    </div>
  );
}
