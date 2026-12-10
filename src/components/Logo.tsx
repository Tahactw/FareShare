// Taha's logo (sent 2026-12-10): transparent hand-drawn badge — ink circle
// outline, citrus "Fare Share" lettering, wiggling swirls, blinking
// sparkles, line-boil filter. One adaptation for the dark theme: the
// standalone ink strokes are cream (#FFF7EB, the Main Button's face
// colour) instead of near-black, which would vanish on the dark header.
// The lettering keeps its black cartoon outline. Styles: globals.css
// (.fs-lg-*). The verbatim black-ink file lives at public/icons/logo.svg
// for the favicon.
export default function Logo({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 400 400"
      role="img"
      aria-hidden="true"
      className={className}
      style={{ overflow: "visible", display: "block" }}
    >
      <defs>
        <linearGradient id="fsLgCitrus" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFB703" />
          <stop offset="50%" stopColor="#FF8800" />
          <stop offset="100%" stopColor="#E8451E" />
        </linearGradient>
        <filter id="fsLgBoil" x="-12%" y="-12%" width="124%" height="124%">
          <feTurbulence
            type="fractalNoise"
            baseFrequency="0.03"
            numOctaves="2"
            seed="1"
            result="noise"
          >
            <animate
              attributeName="seed"
              values="1;2;3;4;1"
              dur="0.8s"
              calcMode="discrete"
              repeatCount="indefinite"
            />
          </feTurbulence>
          <feDisplacementMap
            in="SourceGraphic"
            in2="noise"
            scale="2.2"
            xChannelSelector="R"
            yChannelSelector="G"
          />
        </filter>
      </defs>

      <g filter="url(#fsLgBoil)">
        <circle cx="200" cy="200" r="114" className="fs-lg-ink" />

        <path d="M 76 226 A 126 126 0 0 0 94 274" className="fs-lg-tick" />
        <path d="M 278 96 A 125 125 0 0 1 312 138" className="fs-lg-tick" />
        <path d="M 317 146 A 125 125 0 0 1 320 154" className="fs-lg-tick" />

        <text x="200" y="192" textAnchor="middle" className="fs-lg-word">
          Fare
        </text>
        <text x="200" y="256" textAnchor="middle" className="fs-lg-word">
          Share
        </text>

        <g className="fs-lg-spark-a">
          <path d="M 118 134 L 125 141 M 125 134 L 118 141" className="fs-lg-tick" />
          <path d="M 136 122 L 143 129 M 143 122 L 136 129" className="fs-lg-tick" />
        </g>
        <g className="fs-lg-spark-b">
          <path d="M 121.5 132 L 121.5 142 M 116.5 137 L 126.5 137" className="fs-lg-tick" />
          <path d="M 139.5 120 L 139.5 130 M 134.5 125 L 144.5 125" className="fs-lg-tick" />
        </g>

        <g className="fs-lg-swirl-l">
          <path
            d="M 74 92 C 92 98, 92 120, 76 122 C 66 123, 64 111, 74 111 C 84 111, 74 134, 62 158"
            className="fs-lg-ink"
          />
          <path d="M 52 88 L 52 96 M 48 92 L 56 92" className="fs-lg-tick" />
        </g>

        <g className="fs-lg-swirl-r">
          <path
            d="M 326 242 C 334 218, 356 206, 360 220 C 363 230, 348 232, 347 220 C 346 208, 368 202, 384 212"
            className="fs-lg-ink"
          />
          <path d="M 352 194 L 352 202 M 348 198 L 356 198" className="fs-lg-tick" />
          <path d="M 372 224 L 372 232 M 368 228 L 376 228" className="fs-lg-tick" />
        </g>
      </g>
    </svg>
  );
}
