// Taha's own design (Main_Button.html, sent 2026-12-10; dark variant
// followed minutes later): the Fare Share badge as a tactile push-button
// — dark face on a white lip, the face sinks into the lip when pressed,
// swirls wiggle and sparkles blink in stepped hand-drawn frames, and the
// whole mark boils via feTurbulence.
// Used as the centre «الرئيسية» button in the bottom nav. The press/hover
// mechanics and animations live in globals.css under .fs-mainbtn.
export default function MainButton({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="46 34 344 344"
      role="img"
      aria-hidden="true"
      className={className}
      style={{ overflow: "visible", display: "block" }}
    >
      <defs>
        <linearGradient id="fsMbCitrus" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#FFB703" />
          <stop offset="50%" stopColor="#FF8800" />
          <stop offset="100%" stopColor="#E8451E" />
        </linearGradient>
        <linearGradient id="fsMbFace" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#2A2A32" />
          <stop offset="65%" stopColor="#1E1E24" />
          <stop offset="100%" stopColor="#141418" />
        </linearGradient>
        <filter id="fsMbBoil" x="-12%" y="-12%" width="124%" height="124%">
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

      <g filter="url(#fsMbBoil)">
        {/* Fixed white bottom lip — stays grounded when pressed */}
        <circle className="fs-mb-lip" cx="200" cy="212" r="122" fill="#FFFFFF" />

        {/* Pressable circular button face */}
        <g className="fs-mb-face">
          <circle
            cx="200"
            cy="198"
            r="120"
            fill="url(#fsMbFace)"
            stroke="#FFFFFF"
            strokeWidth="3.6"
          />
          <path
            d="M 220 92 A 106 106 0 0 1 296 154"
            fill="none"
            stroke="#FFFFFF"
            strokeWidth="5.5"
            strokeLinecap="round"
            opacity="0.85"
          />
          <g className="fs-mb-spark-a">
            <path d="M 114 130 L 122 138 M 122 130 L 114 138" className="fs-mb-tick" />
            <path d="M 134 118 L 141 125 M 141 118 L 134 125" className="fs-mb-tick" />
          </g>
          <g className="fs-mb-spark-b">
            <path d="M 118 128 L 118 139 M 112.5 133.5 L 123.5 133.5" className="fs-mb-tick" />
            <path d="M 137.5 116 L 137.5 127 M 132 121.5 L 143 121.5" className="fs-mb-tick" />
          </g>
          <text x="200" y="190" textAnchor="middle" className="fs-mb-word">
            Fare
          </text>
          <text x="200" y="256" textAnchor="middle" className="fs-mb-word">
            Share
          </text>
        </g>

        {/* Outer hand-drawn motion arcs */}
        <path d="M 68 228 A 135 135 0 0 0 88 280" className="fs-mb-tick" />
        <path d="M 282 94 A 132 132 0 0 1 316 140" className="fs-mb-tick" />
        <path d="M 321 148 A 132 132 0 0 1 324 156" className="fs-mb-tick" />
        <path d="M 282 308 A 132 132 0 0 0 314 272" className="fs-mb-tick" />

        {/* Top-left curly loop */}
        <g className="fs-mb-swirl-l">
          <path
            d="M 70 90 C 88 96, 88 118, 72 120 C 62 121, 60 109, 70 109 C 80 109, 70 132, 58 156"
            className="fs-mb-ink"
          />
          <path d="M 48 86 L 48 94 M 44 90 L 52 90" className="fs-mb-tick" />
        </g>

        {/* Middle-right curly loop */}
        <g className="fs-mb-swirl-r">
          <path
            d="M 330 242 C 338 218, 360 206, 364 220 C 367 230, 352 232, 351 220 C 350 208, 372 202, 388 212"
            className="fs-mb-ink"
          />
          <path d="M 356 194 L 356 202 M 352 198 L 360 198" className="fs-mb-tick" />
          <path d="M 376 224 L 376 232 M 372 228 L 380 228" className="fs-mb-tick" />
        </g>
      </g>
    </svg>
  );
}
