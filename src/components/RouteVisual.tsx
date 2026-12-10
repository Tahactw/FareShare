/**
 * Owned route visual for the redesigned landing hero (Gemini spec,
 * 2026-12-10): a curved dashed route from the university pin (right, RTL
 * start) to a destination pin (left, teal), with a pulsing car dot mid-way.
 * Pure inline SVG — no image weight. Dash crawl + pulse live in globals.css
 * under prefers-reduced-motion: no-preference.
 */
export default function RouteVisual({
  destinationLabel = "مدينة نصر",
}: {
  destinationLabel?: string;
}) {
  return (
    <svg
      viewBox="0 0 340 132"
      role="img"
      aria-label={`مسار من جامعة هليوبوليس إلى ${destinationLabel}`}
      className="w-full"
    >
      <defs>
        <linearGradient id="fs-route-grad" x1="1" y1="0" x2="0" y2="0">
          <stop offset="0%" stopColor="#0B63E5" />
          <stop offset="100%" stopColor="#0D9488" />
        </linearGradient>
      </defs>

      {/* route path */}
      <path
        d="M 292 78 C 236 30, 118 108, 52 52"
        fill="none"
        stroke="url(#fs-route-grad)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeDasharray="7 7"
        className="fs-route-path"
      />

      {/* car dot mid-route */}
      <circle cx="176" cy="62" r="13" fill="#0B63E5" opacity="0.18" className="fs-car-pulse" />
      <circle cx="176" cy="62" r="7" fill="#0B63E5" stroke="#FFFFFF" strokeWidth="2.5" />

      {/* university pin (start, right in RTL) */}
      <g>
        <path
          d="M292 58c-9.4 0-17 7.4-17 16.5C275 86 292 100 292 100s17-14 17-25.5C309 65.4 301.4 58 292 58z"
          fill="#0B63E5"
        />
        <circle cx="292" cy="74.5" r="6.5" fill="#FFFFFF" />
        <text x="292" y="120" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0A192F">
          جامعة هليوبوليس
        </text>
      </g>

      {/* destination pin (end, teal) */}
      <g>
        <path
          d="M52 32c-9.4 0-17 7.4-17 16.5C35 60 52 74 52 74s17-14 17-25.5C69 39.4 61.4 32 52 32z"
          fill="#0D9488"
        />
        <circle cx="52" cy="48.5" r="6.5" fill="#FFFFFF" />
        <text x="52" y="94" textAnchor="middle" fontSize="12" fontWeight="700" fill="#0A192F">
          {destinationLabel}
        </text>
      </g>
    </svg>
  );
}
