"use client";

import { useId } from "react";

/**
 * Geometric header brand mark (Gemini strong round 4): a clean 28px
 * orange-gradient squircle with a white route arc between two dots.
 * Colors come from the --fs-brandmark-* tokens in globals.css (#1329),
 * whose values are the former hardcoded hexes in BOTH themes, so the
 * mark renders pixel-identical in dark and light (unlike --fs-brand,
 * which flips to a deeper orange in light).
 * Taha's hand-drawn logo stays only in the BottomNav medallion.
 */
export default function BrandMark({ className = "h-7 w-7" }: { className?: string }) {
  // Per-instance gradient id (same fix as MainButton #671): a fixed id
  // duplicates in the DOM if the mark ever renders twice, and url(#…)
  // then resolves to the first instance.
  const gradientId = `fsBrandmarkGrad-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg viewBox="0 0 28 28" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="var(--fs-brandmark-grad-start)" />
          <stop offset="1" stopColor="var(--fs-brandmark-grad-end)" />
        </linearGradient>
      </defs>
      <rect width="28" height="28" rx="8" fill={`url(#${gradientId})`} />
      <path
        d="M8 20 C8 13, 12 12, 14 10.5 C16 9, 20 9.5, 20 7"
        fill="none"
        stroke="var(--fs-brandmark-ink)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <circle cx="8" cy="20" r="2.6" fill="var(--fs-brandmark-ink)" />
      <circle cx="20" cy="7" r="2.6" fill="var(--fs-brandmark-dot)" />
    </svg>
  );
}
