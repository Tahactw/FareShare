/**
 * Geometric header brand mark (Gemini strong round 4): a clean 28px
 * orange-gradient squircle with a white route arc between two dots.
 * Taha's hand-drawn logo stays only in the BottomNav medallion.
 */
export default function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="fs-brandmark-grad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFB03A" />
          <stop offset="1" stopColor="#F08C00" />
        </linearGradient>
      </defs>
      <rect width="28" height="28" rx="8" fill="url(#fs-brandmark-grad)" />
      <path
        d="M8 20 C8 13, 12 12, 14 10.5 C16 9, 20 9.5, 20 7"
        fill="none"
        stroke="#171717"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="8" cy="20" r="2.6" fill="#171717" />
      <circle cx="20" cy="7" r="2.6" fill="#FFFFFF" />
    </svg>
  );
}
