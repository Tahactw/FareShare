"use client";

import { useEffect, useRef } from "react";

/**
 * OnboardingJourney — premium canvas hero for onboarding.
 *
 * Taha rejected the PR #166 flat top-down route («بسيطة… عايزينها محترفة
 * أكثر، استخدم جيمناي برو بالكانفيس وضبطها أكثر من مرة», 2026-12-15).
 * This is the Gemini 3.1 Pro art-directed replacement, iterated over
 * several render/critique rounds: a layered 2.5D side-view scene —
 * Cairo dusk (dark) / Heliopolis dawn (light) sky, crescent or low sun,
 * drifting clouds, Mokattam ridge + minaret silhouettes, mid-ground
 * blocks and acacias (parallax tied to progress), the university
 * landmark on the right (RTL start) and home on the left, both with
 * lit windows; a foreshortened asphalt avenue with curb, animated lane
 * dashes, goose-neck streetlamps with light cones and pools, date
 * palms; and a detailed fastback sedan (metallic multi-stop paint,
 * glass cabin with driver + student silhouettes, rotating alloy
 * wheels, LED headlight beam, taillight bloom, suspension pitch/bob)
 * that physically drives campus -> home on a damped spring as the
 * student answers. Name -> student appears waving; gender -> silhouette
 * variant; ID ->
 * amber review bay at home; Google instant -> arrival + confetti +
 * passengers fill. Email path never gets confetti or a false promise.
 *
 * Pure projection of props. Theme from data-theme + --fs-* tokens,
 * re-read on theme change. rAF pauses when hidden; reduced motion
 * renders one static frame and repaints on prop changes.
 */

export type OnboardingPhase = "form" | "instant" | "pending";

type Props = {
  /** Target position along the route, 0..1. */
  progress: number;
  /** While the student drags the finish slider, scrub the car directly. */
  scrub?: number | null;
  firstName: string;
  faculty: string;
  gender: "male" | "female" | null;
  phase: OnboardingPhase;
};

// Design space; everything scales to the real canvas width.
const DW = 390;
const DH = 292;
const HORIZON = 212; // ground line / curb top
const ROAD_BOT = 272;
const CAR_Y = 250; // wheel contact line
const CAR_X0 = 270; // campus (right, RTL start)
const CAR_X1 = 92; // home (left)

type Scene = {
  dark: boolean;
  sky: string[];
  far: string;
  mid: string;
  campus: string;
  campusTower: string;
  home: string;
  recess: string;
  curbTop: string;
  curbFace: string;
  asphalt: string[];
  lampPole: string;
  palm: string;
  cloud: string;
  cloudRim: string;
  windowLit: string;
  windowGlass: string;
  carPaint: string[];
  surface: string;
  border: string;
  text: string;
  muted: string;
  brand: string;
  teal: string;
  warning: string;
  ink: string;
};

function readScene(): Scene {
  const dark = document.documentElement.dataset.theme !== "light";
  const cs = getComputedStyle(document.documentElement);
  const v = (n: string, f: string) => cs.getPropertyValue(n).trim() || f;
  const base = {
    surface: v("--fs-surface", dark ? "#1A2326" : "#FFFFFF"),
    border: v("--fs-border", dark ? "#2F3F44" : "#E2DDD5"),
    text: v("--fs-text", dark ? "#F2F6F7" : "#141A1C"),
    muted: v("--fs-text-muted", dark ? "#9BAEB3" : "#4E5D61"),
    brand: v("--fs-brand", "#FF9605"),
    teal: v("--fs-teal", dark ? "#34D399" : "#0F766E"),
    warning: v("--fs-warning", dark ? "#FBBF24" : "#B45309"),
    ink: v("--fs-ink", "#171717"),
  };
  if (dark) {
    return {
      ...base,
      dark,
      sky: ["#17142A", "#241C38", "#3A2740", "#6B3A36", "#A85A30"],
      far: "#241E33",
      mid: "#2C2438",
      campus: "#453A4C",
      campusTower: "#463A4A",
      home: "#42384A",
      recess: "#0C1218",
      curbTop: "#28333B",
      curbFace: "#141B20",
      asphalt: ["#141B20", "#1D262C", "#0E1317"],
      lampPole: "#33424C",
      palm: "#122019",
      cloud: "#1A2431",
      cloudRim: "rgba(255,150,5,0.20)",
      windowLit: "#FFB03A",
      windowGlass: "#10181F",
      carPaint: ["#FBF7EE", "#EFE6D6", "#D9C9AE", "#A89274", "#77644C"],
    };
  }
  return {
    ...base,
    dark,
    sky: ["#A9CBE8", "#CFE2F0", "#F2E7D8", "#FBDDB8", "#FFE9C9"],
    far: "#DCCDB4",
    mid: "#CDB99C",
    campus: "#C9B28E",
    campusTower: "#D8C29C",
    home: "#D3BC97",
    recess: "#8A7A63",
    curbTop: "#E9E2D4",
    curbFace: "#B9AE9C",
    asphalt: ["#4B545B", "#5D676F", "#3F474E"],
    lampPole: "#6E7A81",
    palm: "#3E5C46",
    cloud: "rgba(255,255,255,0.85)",
    cloudRim: "rgba(255,150,5,0.14)",
    windowLit: "#FFD9A0",
    windowGlass: "#7FA3B8",
    carPaint: ["#5A6B7A", "#3D4C5C", "#2A3642", "#1D2731", "#141C24"],
  };
}

// Deterministic pseudo-random so stars/windows/speckles never reshuffle.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

type Particle = {
  x: number; y: number; vx: number; vy: number;
  size: number; color: string; rot: number; vr: number; born: number;
};

export default function OnboardingJourney({
  progress,
  scrub = null,
  firstName,
  faculty,
  gender,
  phase,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef({ progress, scrub, firstName, faculty, gender, phase });
  stateRef.current = { progress, scrub, firstName, faculty, gender, phase };
  const repaintRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let sc = readScene();
    let width = DW;
    let raf = 0;
    let running = true;
    let t = reduced ? stateRef.current.progress : 0.02;
    let velocity = 0;
    let wheelAngle = 0;
    let dashOffset = 0;
    let lastCarX = CAR_X0;
    let phaseSince = performance.now();
    let lastPhase = stateRef.current.phase;
    let particles: Particle[] = [];
    let confettiFired = false;
    let lastDraw = 0;
    let lastNow = performance.now();

    const stars = (() => {
      const r = rng(42);
      return Array.from({ length: 46 }, () => ({
        x: r() * DW, y: 8 + r() * 110, r: 0.6 + r() * 1.1,
        ph: r() * Math.PI * 2, f: 0.6 + r() * 1.4,
      }));
    })();
    const motes = (() => {
      const r = rng(7);
      return Array.from({ length: 16 }, () => ({
        x: r() * DW, y: 120 + r() * 110, r: 0.8 + r() * 1.2,
        ph: r() * Math.PI * 2, sp: 0.25 + r() * 0.5,
      }));
    })();
    const speckle = (() => {
      const r = rng(99);
      return Array.from({ length: 260 }, () => ({
        x: r() * DW, y: HORIZON + 6 + r() * (ROAD_BOT - HORIZON - 6),
        a: 0.02 + r() * 0.05,
      }));
    })();

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      width = Math.max(280, rect.width);
      const height = Math.max(160, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      // Uniform scale (no vertical squash); crop the empty sky band so
      // the visible design window is y 44..292 in a 248px frame. Shorter
      // frames (200px, Gemini polish) crop more sky, never the car/road:
      // the bottom of the design window stays anchored.
      const scale = width / DW;
      const yOff = Math.max(0, 44 + (248 - height) / scale);
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, -yOff * scale * dpr);
      if (reduced) draw(performance.now());
    };

    const carX = () => CAR_X0 + (CAR_X1 - CAR_X0) * t;

    /* ---------- sky ---------- */
    const drawSky = (now: number) => {
      const g = ctx.createLinearGradient(0, 0, 0, HORIZON + 30);
      const stops = [0, 0.42, 0.68, 0.88, 1];
      sc.sky.forEach((c, i) => g.addColorStop(stops[i], c));
      ctx.fillStyle = g;
      ctx.fillRect(-60, 0, DW + 120, DH);

      if (sc.dark) {
        for (const s of stars) {
          const a = reduced ? 0.4 : 0.18 + 0.34 * (0.5 + 0.5 * Math.sin(now / 900 * s.f + s.ph));
          ctx.globalAlpha = a;
          ctx.fillStyle = "#E8EEF7";
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        // crescent moon + bloom
        const mx = 196, my = 72;
        const bloom = ctx.createRadialGradient(mx, my, 4, mx, my, 52);
        bloom.addColorStop(0, "rgba(255,246,220,0.20)");
        bloom.addColorStop(1, "rgba(255,246,220,0)");
        ctx.fillStyle = bloom;
        ctx.beginPath(); ctx.arc(mx, my, 52, 0, Math.PI * 2); ctx.fill();
        // true crescent: outer arc + offset inner arc
        ctx.beginPath();
        ctx.arc(mx, my, 10.5, Math.PI * 0.38, Math.PI * 1.62, false);
        ctx.quadraticCurveTo(mx - 5.5, my, mx + Math.cos(Math.PI * 0.38) * 10.5, my + Math.sin(Math.PI * 0.38) * 10.5);
        ctx.closePath();
        ctx.fillStyle = "rgba(255,240,210,0.92)";
        ctx.fill();
        // horizon afterglow
        const glow = ctx.createRadialGradient(DW * 0.72, HORIZON, 10, DW * 0.72, HORIZON, 230);
        glow.addColorStop(0, "rgba(255,140,40,0.20)");
        glow.addColorStop(1, "rgba(255,140,40,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(0, 60, DW, HORIZON - 40);
      } else {
        // low dawn sun behind campus
        const sx = 316, sy = 168;
        const corona = ctx.createRadialGradient(sx, sy, 6, sx, sy, 130);
        corona.addColorStop(0, "rgba(255,190,90,0.55)");
        corona.addColorStop(0.35, "rgba(255,150,5,0.22)");
        corona.addColorStop(1, "rgba(255,150,5,0)");
        ctx.fillStyle = corona;
        ctx.beginPath(); ctx.arc(sx, sy, 130, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#FFFDF4";
        ctx.beginPath(); ctx.arc(sx, sy, 21, 0, Math.PI * 2); ctx.fill();
      }

      // clouds: thin layered cirrus bands, warm-lit undersides
      const drift = reduced ? 0 : (now / 32000) % 1;
      const bands: Array<[number, number, number, number]> = [
        [70, 82, 180, 13], [255, 68, 200, 12], [150, 102, 150, 10], [335, 96, 140, 10],
      ];
      for (const [cx, cy, w, h] of bands) {
        const x = ((cx + drift * 46) % (DW + 220)) - 110;
        for (let layer = 0; layer < 3; layer++) {
          const ly = cy + layer * 3.2;
          const lw = w * (1 - layer * 0.16);
          const cg = ctx.createLinearGradient(x - lw / 2, 0, x + lw / 2, 0);
          const a = sc.dark ? 0.20 - layer * 0.05 : 0.42 - layer * 0.1;
          const col = sc.dark ? "86,64,84" : "255,252,246";
          cg.addColorStop(0, `rgba(${col},0)`);
          cg.addColorStop(0.5, `rgba(${col},${a})`);
          cg.addColorStop(1, `rgba(${col},0)`);
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.ellipse(x, ly, lw / 2, h - layer * 1.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // diagonal light shafts from the low sun (right)
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (let i = 0; i < 3; i++) {
        const sx0 = 330 - i * 46;
        const shaft = ctx.createLinearGradient(sx0, 90, sx0 - 150, HORIZON);
        shaft.addColorStop(0, sc.dark ? "rgba(255,150,60,0.02)" : "rgba(255,180,90,0)");
        shaft.addColorStop(1, "rgba(255,150,60,0)");
        ctx.fillStyle = shaft;
        ctx.beginPath();
        ctx.moveTo(sx0, 84);
        ctx.lineTo(sx0 + 26, 84);
        ctx.lineTo(sx0 - 118, HORIZON);
        ctx.lineTo(sx0 - 158, HORIZON);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // distant swallows
      if (!reduced) {
        ctx.strokeStyle = sc.dark ? "rgba(220,230,245,0.5)" : "rgba(60,70,80,0.55)";
        ctx.lineWidth = 1.3;
        ctx.lineCap = "round";
        for (let i = 0; i < 3; i++) {
          const bx = ((now / 90 + i * 130) % (DW + 120)) - 60;
          const by = 52 + i * 14 + Math.sin(now / 700 + i * 2) * 4;
          const flap = Math.sin(now / 160 + i * 1.7) * 2.6;
          ctx.beginPath();
          ctx.moveTo(bx - 5, by - flap);
          ctx.quadraticCurveTo(bx - 1.5, by + 1.5, bx, by);
          ctx.quadraticCurveTo(bx + 1.5, by + 1.5, bx + 5, by - flap);
          ctx.stroke();
        }
      }
    };

    /* ---------- parallax silhouettes ---------- */
    const drawFar = () => {
      const shift = (t - 0.5) * 14;
      ctx.save();
      ctx.translate(-shift, 0);
      ctx.fillStyle = sc.far;
      // Mokattam ridge
      ctx.beginPath();
      ctx.moveTo(-70, HORIZON);
      ctx.lineTo(-70, 186);
      ctx.quadraticCurveTo(30, 164, 110, 180);
      ctx.quadraticCurveTo(190, 194, 260, 178);
      ctx.quadraticCurveTo(340, 162, 460, 184);
      ctx.lineTo(460, HORIZON);
      ctx.closePath();
      ctx.fill();
      // minarets + domes
      const minaret = (x: number, h: number) => {
        ctx.fillRect(x - 1.6, HORIZON - h, 3.2, h);
        ctx.beginPath();
        ctx.moveTo(x - 3.4, HORIZON - h);
        ctx.lineTo(x, HORIZON - h - 12);
        ctx.lineTo(x + 3.4, HORIZON - h);
        ctx.closePath(); ctx.fill();
        ctx.fillRect(x - 3.6, HORIZON - h + 14, 7.2, 2.4);
      };
      minaret(120, 58);
      minaret(238, 44);
      for (const [x, r] of [[152, 15], [268, 11]] as const) {
        ctx.beginPath();
        ctx.arc(x, HORIZON - 6, r, Math.PI, 0);
        ctx.fill();
        ctx.fillRect(x - r, HORIZON - 8, r * 2, 8);
      }
      ctx.restore();
    };

    const drawMid = () => {
      const shift = (t - 0.5) * 30;
      ctx.save();
      ctx.translate(-shift, 0);
      ctx.fillStyle = sc.mid;
      const blocks: Array<[number, number, number]> = [
        [-40, 34, 40], [6, 26, 30], [120, 30, 46], [158, 22, 34],
        [196, 34, 52], [238, 24, 36], [392, 30, 44], [428, 26, 34],
      ];
      for (const [x, w, h] of blocks) {
        ctx.fillRect(x, HORIZON - h, w, h);
        ctx.fillRect(x - 1.5, HORIZON - h - 3, w + 3, 3);
      }
      // sparse lit windows in mid blocks (dark only)
      if (sc.dark) {
        const r = rng(31);
        ctx.fillStyle = "rgba(255,176,58,0.5)";
        for (const [x, w, h] of blocks) {
          for (let i = 0; i < 5; i++) {
            if (r() > 0.45) ctx.fillRect(x + 3 + r() * (w - 7), HORIZON - h + 5 + r() * (h - 12), 2.6, 3.6);
          }
        }
      }
      // canopy trees: branching trunks + clustered foliage masses
      for (const [x, sc2] of [[96, 1], [186, 0.82], [282, 0.92]] as const) {
        ctx.strokeStyle = sc.dark ? "#1C2420" : "#5C4630";
        ctx.lineCap = "round";
        ctx.lineWidth = 2.6 * sc2;
        ctx.beginPath();
        ctx.moveTo(x, HORIZON);
        ctx.quadraticCurveTo(x + 1.5 * sc2, HORIZON - 13 * sc2, x + 3 * sc2, HORIZON - 22 * sc2);
        ctx.stroke();
        ctx.lineWidth = 1.5 * sc2;
        for (const dir of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(x + 2 * sc2, HORIZON - 16 * sc2);
          ctx.quadraticCurveTo(x + dir * 8 * sc2, HORIZON - 22 * sc2, x + dir * 13 * sc2, HORIZON - 27 * sc2);
          ctx.stroke();
        }
        const blobs: Array<[number, number, number]> = [
          [0, -31, 13], [-12, -26, 9.5], [12, -27, 10], [-5, -36, 8.5], [6, -37, 9], [-16, -31, 7], [16, -32, 7.5],
        ];
        for (const [ox, oy, r] of blobs) {
          const fg = ctx.createRadialGradient(
            x + (ox + 4) * sc2, HORIZON + (oy - 4) * sc2, 2,
            x + ox * sc2, HORIZON + oy * sc2, r * sc2,
          );
          fg.addColorStop(0, sc.dark ? "#2A3D34" : "#6E8A72");
          fg.addColorStop(1, sc.dark ? "#18261F" : "#4A6650");
          ctx.fillStyle = fg;
          ctx.beginPath();
          ctx.ellipse(x + ox * sc2, HORIZON + oy * sc2, r * sc2, r * 0.78 * sc2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        // warm rim flecks on sun side
        ctx.fillStyle = sc.dark ? "rgba(255,170,80,0.20)" : "rgba(255,190,100,0.35)";
        const rr = rng(500 + x);
        for (let i = 0; i < 9; i++) {
          ctx.beginPath();
          ctx.arc(x + (4 + rr() * 16) * sc2, HORIZON - (26 + rr() * 15) * sc2, 1.1 * sc2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    };

    /* ---------- landmarks ---------- */
    const lancet = (x: number, y: number, w: number, h: number, fill: string, alpha: number) => {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.lineTo(x, y + w * 0.7);
      ctx.quadraticCurveTo(x + w / 2, y - w * 0.35, x + w, y + w * 0.7);
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 1;
    };

    const drawCampus = (now: number) => {
      const base = HORIZON;
      // main wing + tower (right side)
      // 2.5D right side-return plane, darkened
      ctx.fillStyle = sc.dark ? "#161F27" : "#A08B6E";
      ctx.beginPath();
      ctx.moveTo(388, base - 60);
      ctx.lineTo(398, base - 54);
      ctx.lineTo(398, base);
      ctx.lineTo(388, base);
      ctx.closePath();
      ctx.fill();
      const campusGrad = ctx.createLinearGradient(292, base - 84, 388, base);
      campusGrad.addColorStop(0, sc.campusTower);
      campusGrad.addColorStop(0.55, sc.campus);
      campusGrad.addColorStop(1, sc.dark ? "#2A2230" : "#B39A72");
      ctx.fillStyle = campusGrad;
      ctx.fillRect(292, base - 60, 96, 60);
      ctx.fillStyle = campusGrad;
      ctx.fillRect(322, base - 84, 38, 84);
      // warm rim light on the sun-facing (right) edges
      ctx.strokeStyle = sc.dark ? "rgba(255,170,80,0.45)" : "rgba(255,190,110,0.65)";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(387.4, base - 60); ctx.lineTo(387.4, base);
      ctx.moveTo(359.4, base - 84); ctx.lineTo(359.4, base - 60);
      ctx.stroke();
      // dome + finial
      ctx.beginPath();
      ctx.moveTo(320, base - 84);
      ctx.quadraticCurveTo(341, base - 108, 362, base - 84);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(340.2, base - 118, 1.6, 14);
      ctx.beginPath();
      ctx.arc(341, base - 119, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = sc.brand;
      ctx.fill();
      // cornice bands
      ctx.fillStyle = sc.dark ? "rgba(255,176,58,0.35)" : "rgba(140,74,39,0.55)";
      ctx.fillRect(292, base - 62, 96, 2.2);
      ctx.fillRect(322, base - 86, 38, 2.2);
      // brise-soleil louvers on wing
      ctx.strokeStyle = sc.dark ? "rgba(255,255,255,0.07)" : "rgba(90,70,50,0.18)";
      ctx.lineWidth = 1;
      for (let x = 297; x < 386; x += 5) {
        if (x > 320 && x < 362) continue;
        ctx.beginPath();
        ctx.moveTo(x, base - 56);
        ctx.lineTo(x, base - 30);
        ctx.stroke();
      }
      // lit lancet windows, varied, some dark
      const r = rng(1234);
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < 6; i++) {
          const x = 298 + i * 15.5;
          if (x > 318 && x < 358) continue;
          const lit = r() > 0.3;
          const a = lit ? (sc.dark ? 0.55 + r() * 0.4 : 0.85) : 1;
          lancet(x, base - 54 + row * 24, 6.5, 15,
            lit ? (sc.dark ? sc.windowLit : sc.windowGlass) : sc.windowGlass, a);
        }
      }
      // tower windows
      for (let i = 0; i < 3; i++) {
        lancet(331 + i * 10, base - 76, 5.5, 13,
          sc.dark ? sc.windowLit : sc.windowGlass, sc.dark ? 0.8 : 0.9);
      }
      // ground colonnade arches (recessed, warm inside)
      for (let i = 0; i < 5; i++) {
        const x = 297 + i * 18.5;
        lancet(x, base - 24, 11, 24, sc.recess, 1);
        lancet(x + 2, base - 21, 7, 21, sc.windowLit, sc.dark ? 0.28 : 0.35);
      }
      // entrance glow pool
      if (sc.dark) {
        const g = ctx.createRadialGradient(341, base, 4, 341, base, 62);
        g.addColorStop(0, "rgba(255,150,5,0.16)");
        g.addColorStop(1, "rgba(255,150,5,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(341, base + 4, 62, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // beacon dot at step 0 area
      if (sc.dark) {
        const halo = ctx.createRadialGradient(341, base - 119, 1, 341, base - 119, 15);
        halo.addColorStop(0, "rgba(255,150,5,0.30)");
        halo.addColorStop(1, "rgba(255,150,5,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(341, base - 119, 15, 0, Math.PI * 2);
        ctx.fill();
      }
      // gateposts + garden wall + hedge seam
      ctx.fillStyle = sc.dark ? "#2A3742" : "#B3A186";
      ctx.fillRect(284, base - 19, 6, 19);
      ctx.fillRect(392, base - 19, 6, 19);
      ctx.beginPath(); ctx.arc(287, base - 20, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(395, base - 20, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillRect(262, base - 9, 22, 9);
      ctx.fillStyle = sc.dark ? "#152424" : "#47624C";
      for (let hx2 = 290; hx2 < 392; hx2 += 13) {
        ctx.beginPath();
        ctx.ellipse(hx2, base - 2, 9, 5.5, 0, Math.PI, 0);
        ctx.fill();
      }
      ctx.fillStyle = sc.dark ? "#1E3331" : "#55755C";
      for (let hx2 = 297; hx2 < 392; hx2 += 17) {
        ctx.beginPath();
        ctx.ellipse(hx2, base - 3.5, 7, 4.5, 0, Math.PI, 0);
        ctx.fill();
      }
      // entrance sign plaque (integrated, not floating text)
      roundRect(ctx, 290, base - 30, 42, 15, 4);
      ctx.fillStyle = sc.dark ? "rgba(24,20,32,0.88)" : "rgba(255,251,243,0.92)";
      ctx.fill();
      ctx.strokeStyle = sc.dark ? "rgba(255,170,80,0.4)" : "rgba(168,110,50,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = "700 10px 'Playpen Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = sc.dark ? "#F5E7D3" : "#5C4326";
      ctx.fillText("الجامعة", 311, base - 19.5);
    };

    const drawHome = (now: number) => {
      const s = stateRef.current;
      const base = HORIZON;
      const warmth = 0.3 + 0.7 * t; // windows warm as car approaches
      ctx.fillStyle = sc.dark ? "#151E25" : "#AB9878";
      ctx.beginPath();
      ctx.moveTo(14, base - 56);
      ctx.lineTo(4, base - 50);
      ctx.lineTo(4, base);
      ctx.lineTo(14, base);
      ctx.closePath();
      ctx.fill();
      const homeGrad = ctx.createLinearGradient(14, base - 68, 84, base);
      homeGrad.addColorStop(0, sc.dark ? "#453A48" : "#DEC49E");
      homeGrad.addColorStop(1, sc.home);
      ctx.fillStyle = homeGrad;
      ctx.fillRect(14, base - 56, 70, 56);
      ctx.strokeStyle = sc.dark ? "rgba(255,170,80,0.4)" : "rgba(255,190,110,0.6)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(83.4, base - 56); ctx.lineTo(83.4, base);
      ctx.stroke();
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(14, base - 55, 70, 5);
      ctx.fillRect(24, base - 68, 50, 14); // stepped parapet block
      // cornice + terracotta band
      ctx.fillStyle = sc.dark ? "#8C4A27" : "#D97736";
      ctx.fillRect(12, base - 58, 74, 3);
      ctx.fillRect(22, base - 70, 54, 2.4);
      // balcony slab + railing
      ctx.fillStyle = sc.dark ? "#26333C" : "#B7A88F";
      ctx.fillRect(9, base - 30, 80, 4);
      ctx.strokeStyle = sc.dark ? "rgba(255,255,255,0.16)" : "rgba(70,58,44,0.4)";
      ctx.lineWidth = 1;
      for (let x = 12; x < 87; x += 4) {
        ctx.beginPath();
        ctx.moveTo(x, base - 30);
        ctx.lineTo(x, base - 38);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(9, base - 38);
      ctx.lineTo(89, base - 38);
      ctx.stroke();
      // windows (warm up with progress)
      const win = (x: number, y: number, lit: boolean) => {
        ctx.fillStyle = sc.recess;
        ctx.fillRect(x - 1, y - 1, 10, 14);
        ctx.fillStyle = lit ? "#FDBA74" : sc.windowGlass;
        ctx.globalAlpha = lit ? (sc.dark ? warmth : 0.55 + 0.4 * t) : 1;
        ctx.fillRect(x, y, 8, 12);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = sc.dark ? "rgba(0,0,0,0.35)" : "rgba(70,58,44,0.35)";
        ctx.beginPath();
        ctx.moveTo(x + 4, y);
        ctx.lineTo(x + 4, y + 12);
        ctx.stroke();
      };
      win(24, base - 50, true);
      win(58, base - 50, t > 0.45);
      win(24, base - 22, t > 0.7);
      win(62, base - 22, true);
      // arched doorway with porch glow
      lancet(42, base - 24, 13, 24, sc.recess, 1);
      lancet(44, base - 21.5, 9, 21.5, sc.windowLit, sc.dark ? 0.35 + 0.5 * t : 0.4 + 0.3 * t);
      if (sc.dark) {
        const g = ctx.createRadialGradient(48, base, 3, 48, base, 46);
        g.addColorStop(0, `rgba(255,170,60,${0.10 + 0.14 * t})`);
        g.addColorStop(1, "rgba(255,170,60,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(48, base + 5, 46, 10, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // arrival pulse ring (instant)
      if (s.phase === "instant" && !reduced) {
        const ph = ((now - phaseSince) / 1400) % 1;
        ctx.strokeStyle = sc.teal;
        ctx.globalAlpha = 0.5 * (1 - ph);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(48, base - 12, 14 + ph * 30, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = sc.dark ? "#152424" : "#47624C";
      for (let hx2 = 10; hx2 < 90; hx2 += 12) {
        if (hx2 > 36 && hx2 < 58) continue; // doorway path
        ctx.beginPath();
        ctx.ellipse(hx2, base - 2, 8.5, 5, 0, Math.PI, 0);
        ctx.fill();
      }
      roundRect(ctx, 30, base - 79, 36, 14, 4);
      ctx.fillStyle = sc.dark ? "rgba(24,20,32,0.88)" : "rgba(255,251,243,0.92)";
      ctx.fill();
      ctx.strokeStyle = sc.dark ? "rgba(255,170,80,0.4)" : "rgba(168,110,50,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.font = "700 10px 'Playpen Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = sc.dark ? "#F5E7D3" : "#5C4326";
      ctx.fillText("البيت", 48, base - 69);
    };

    /* ---------- road, lamps, palms ---------- */
    const drawRoad = (now: number) => {
      // sidewalk
      ctx.fillStyle = sc.curbTop;
      ctx.fillRect(-60, HORIZON, DW + 120, 5);
      ctx.fillStyle = sc.curbFace;
      ctx.fillRect(-60, HORIZON + 5, DW + 120, 3);
      // pavement joints
      ctx.strokeStyle = sc.dark ? "rgba(255,255,255,0.05)" : "rgba(90,75,55,0.15)";
      ctx.lineWidth = 1;
      for (let x = 0; x < DW; x += 34) {
        ctx.beginPath();
        ctx.moveTo(x, HORIZON);
        ctx.lineTo(x - 3, HORIZON + 5);
        ctx.stroke();
      }
      // asphalt
      const g = ctx.createLinearGradient(0, HORIZON + 8, 0, ROAD_BOT);
      g.addColorStop(0, sc.asphalt[0]);
      g.addColorStop(0.45, sc.asphalt[1]);
      g.addColorStop(1, sc.asphalt[2]);
      ctx.fillStyle = g;
      ctx.fillRect(-60, HORIZON + 8, DW + 120, ROAD_BOT - HORIZON - 8);
      // speckle texture
      ctx.fillStyle = sc.dark ? "#FFFFFF" : "#000000";
      for (const p of speckle) {
        ctx.globalAlpha = p.a * 0.55;
        ctx.fillRect(p.x, p.y, 2, 1);
      }
      ctx.globalAlpha = 1;
      // far shoulder line
      ctx.fillStyle = sc.dark ? "rgba(255,255,255,0.13)" : "rgba(255,255,255,0.35)";
      ctx.fillRect(-60, HORIZON + 11, DW + 120, 1.4);
      // completed-route glow trail behind car (from campus to car)
      const cx = carX();
      if (t > 0.03) {
        const tg = ctx.createLinearGradient(CAR_X0, 0, cx, 0);
        tg.addColorStop(0, "rgba(255,150,5,0.0)");
        tg.addColorStop(1, sc.dark ? "rgba(255,160,40,0.30)" : "rgba(255,140,0,0.35)");
        ctx.fillStyle = tg;
        ctx.beginPath();
        ctx.ellipse((CAR_X0 + cx) / 2, CAR_Y + 3, Math.abs(CAR_X0 - cx) / 2, 7, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // center dashes, flowing with car travel
      ctx.strokeStyle = sc.dark ? "rgba(245,232,210,0.34)" : "rgba(255,246,228,0.5)";
      ctx.lineWidth = 2.4;
      ctx.lineCap = "round";
      ctx.setLineDash([16, 22]);
      ctx.lineDashOffset = dashOffset;
      ctx.beginPath();
      ctx.moveTo(-60, 263);
      ctx.lineTo(DW + 60, 263);
      ctx.stroke();
      ctx.setLineDash([]);
      // foreground strip below road (feathers into sheet)
      const fg = ctx.createLinearGradient(0, ROAD_BOT, 0, DH);
      fg.addColorStop(0, sc.asphalt[2]);
      fg.addColorStop(1, sc.surface);
      ctx.fillStyle = fg;
      ctx.fillRect(-60, ROAD_BOT, DW + 120, DH - ROAD_BOT);

      // streetlamps
      for (const lx of [104, 196, 286]) {
        const topY = 150;
        ctx.strokeStyle = sc.lampPole;
        ctx.lineWidth = 2.6;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(lx, HORIZON);
        ctx.lineTo(lx, topY + 16);
        ctx.quadraticCurveTo(lx, topY, lx - 20, topY);
        ctx.stroke();
        // lamp head
        ctx.fillStyle = sc.lampPole;
        roundRect(ctx, lx - 30, topY - 2.5, 13, 5, 2.5);
        ctx.fill();
        const flicker = reduced ? 1 : 0.94 + 0.06 * Math.sin(now / 300 + lx);
        // bulb + cone + pool (dark hero detail; faint in light)
        const coneA = (sc.dark ? 0.13 : 0.035) * flicker;
        const cone = ctx.createLinearGradient(0, topY, 0, 246);
        cone.addColorStop(0, `rgba(255,190,90,${coneA})`);
        cone.addColorStop(1, "rgba(255,190,90,0)");
        ctx.fillStyle = cone;
        ctx.beginPath();
        ctx.moveTo(lx - 29, topY + 2);
        ctx.lineTo(lx - 18, topY + 2);
        ctx.lineTo(lx + 8, 246);
        ctx.lineTo(lx - 56, 246);
        ctx.closePath();
        ctx.fill();
        const pool = ctx.createRadialGradient(lx - 24, 246, 2, lx - 24, 246, 40);
        pool.addColorStop(0, `rgba(255,180,80,${(sc.dark ? 0.20 : 0.10) * flicker})`);
        pool.addColorStop(1, "rgba(255,180,80,0)");
        ctx.fillStyle = pool;
        ctx.beginPath();
        ctx.ellipse(lx - 24, 246, 40, 7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFE3AC";
        ctx.beginPath();
        ctx.ellipse(lx - 23.5, topY + 2, 4.6, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // date palms behind curb
      const palm = (x: number, s: number, lean: number) => {
        const tx = x + lean, ty = HORIZON - 58 * s;
        // tapered trunk polygon with bark notches
        ctx.fillStyle = sc.dark ? "#223128" : "#6B543C";
        ctx.beginPath();
        ctx.moveTo(x - 3.6 * s, HORIZON);
        ctx.quadraticCurveTo(x + lean * 0.4 - 2 * s, HORIZON - 32 * s, tx - 1.3 * s, ty);
        ctx.lineTo(tx + 1.3 * s, ty);
        ctx.quadraticCurveTo(x + lean * 0.4 + 2.4 * s, HORIZON - 32 * s, x + 3.6 * s, HORIZON);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = sc.dark ? "rgba(0,0,0,0.35)" : "rgba(60,44,28,0.4)";
        ctx.lineWidth = 1;
        for (let i = 1; i <= 4; i++) {
          const yy = HORIZON - i * 12 * s;
          const xx = x + lean * (i / 5) * 0.85;
          ctx.beginPath();
          ctx.moveTo(xx - 2.6 * s, yy);
          ctx.lineTo(xx + 2.6 * s, yy - 2.4 * s);
          ctx.stroke();
        }
        for (let i = 0; i < 11; i++) {
          const ang = Math.PI * (0.02 + i * 0.096);
          const len = (28 + (i % 3) * 6) * s;
          ctx.strokeStyle = i % 2 ? (sc.dark ? "#1F3634" : "#4D7057") : sc.palm;
          ctx.lineWidth = 1.9 * s;
          ctx.lineCap = "round";
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.quadraticCurveTo(
            tx + Math.cos(ang) * len * 0.6,
            ty - Math.sin(ang) * len * 0.8,
            tx + Math.cos(ang) * len,
            ty - Math.sin(ang) * len * 0.32 + 11 * s,
          );
          ctx.stroke();
        }
        // date teardrops tucked in crown
        ctx.fillStyle = sc.dark ? "rgba(184,93,25,0.8)" : "rgba(201,110,30,0.85)";
        for (const [ox, oy] of [[-3.4, 4.6], [3.2, 5.4]] as const) {
          ctx.beginPath();
          ctx.ellipse(tx + ox * s, ty + oy * s, 2 * s, 3.2 * s, ox * 0.06, 0, Math.PI * 2);
          ctx.fill();
        }
      };
      palm(150, 0.92, -10);
      palm(258, 0.78, 9);
      palm(96, 0.66, -7);
    };

    /* ---------- the car ---------- */
    const drawWheel = (x: number, y: number) => {
      // tire with sidewall shading
      const tire = ctx.createRadialGradient(x - 2, y - 3, 2, x, y, 10);
      tire.addColorStop(0, "#2A3138");
      tire.addColorStop(0.72, "#14181D");
      tire.addColorStop(1, "#0A0D10");
      ctx.fillStyle = tire;
      ctx.beginPath(); ctx.arc(x, y, 9.6, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(255,220,180,0.14)";
      ctx.lineWidth = 0.9;
      ctx.beginPath(); ctx.arc(x, y, 9.1, Math.PI * 1.05, Math.PI * 1.75); ctx.stroke();
      // alloy disc
      const rim = ctx.createRadialGradient(x - 1.5, y - 2, 1, x, y, 6.4);
      rim.addColorStop(0, "#C7D0D8");
      rim.addColorStop(0.6, "#8B97A2");
      rim.addColorStop(1, "#5A6672");
      ctx.fillStyle = rim;
      ctx.beginPath(); ctx.arc(x, y, 6.1, 0, Math.PI * 2); ctx.fill();
      // five split spokes (dark cutouts over the disc)
      ctx.strokeStyle = "#232A31";
      ctx.lineWidth = 1.3;
      ctx.lineCap = "round";
      for (let i = 0; i < 5; i++) {
        const a = wheelAngle + (i * Math.PI * 2) / 5;
        for (const off of [-0.16, 0.16]) {
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a + off) * 2.1, y + Math.sin(a + off) * 2.1);
          ctx.lineTo(x + Math.cos(a + off * 0.55) * 5.5, y + Math.sin(a + off * 0.55) * 5.5);
          ctx.stroke();
        }
      }
      ctx.fillStyle = "#39434C";
      ctx.beginPath(); ctx.arc(x, y, 1.9, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = sc.brand;
      ctx.beginPath(); ctx.arc(x, y, 0.85, 0, Math.PI * 2); ctx.fill();
    };

    const silhouette = (x: number, y: number, kind: "driver" | "female" | "male" | "guest", alpha: number, wave = 0) => {
      if (alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      const skin = kind === "female" ? "#E8B48C" : kind === "guest" ? "#C98A5E" : "#D99E70";
      const cloth = kind === "driver" ? "#2F5D5A" : kind === "female" ? "#7A4A5E" : kind === "guest" ? "#B0623A" : "#3E5A78";
      // torso / shoulders with fabric shading
      const torso = ctx.createLinearGradient(x - 7, y, x + 7, y + 14);
      torso.addColorStop(0, cloth);
      torso.addColorStop(1, "rgba(16,20,26,0.55)");
      ctx.fillStyle = torso;
      ctx.beginPath();
      ctx.ellipse(x, y + 10.5, 7.8, 6, 0, Math.PI, 0);
      ctx.fill();
      ctx.fillRect(x - 7.2, y + 9.5, 14.4, 6);
      // waving arm (student greeting) — sleeve + hand
      if (wave > 0) {
        const sway = Math.sin(wave) * 1.6;
        ctx.strokeStyle = cloth;
        ctx.lineWidth = 3;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x - 5.5, y + 8);
        ctx.quadraticCurveTo(x - 9.5, y + 3, x - 10.5 + sway, y - 3.5);
        ctx.stroke();
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.arc(x - 10.5 + sway, y - 4.6, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      // neck + head
      ctx.fillStyle = skin;
      ctx.fillRect(x - 1.6, y + 3, 3.2, 4);
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      // soft face shading + warm rim on sun side
      ctx.fillStyle = "rgba(120,70,40,0.16)";
      ctx.beginPath();
      ctx.arc(x - 1.6, y + 0.8, 3.9, Math.PI * 0.4, Math.PI * 1.25);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,205,150,0.65)";
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(x, y, 4.5, Math.PI * 1.55, Math.PI * 2.05);
      ctx.stroke();
      if (kind === "female") {
        // hijab: draped shape framing the face, sage-plum cloth
        ctx.fillStyle = "#8A5A72";
        ctx.beginPath();
        ctx.moveTo(x - 5.6, y + 1);
        ctx.quadraticCurveTo(x - 6.4, y + 9, x - 4.6, y + 13);
        ctx.lineTo(x + 4.6, y + 13);
        ctx.quadraticCurveTo(x + 6.4, y + 9, x + 5.6, y + 1);
        ctx.quadraticCurveTo(x + 5.2, y - 5.6, x, y - 5.9);
        ctx.quadraticCurveTo(x - 5.2, y - 5.6, x - 5.6, y + 1);
        ctx.closePath();
        ctx.fill();
        // face opening
        ctx.fillStyle = skin;
        ctx.beginPath();
        ctx.ellipse(x - 0.4, y + 0.4, 3.5, 4, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "rgba(255,205,150,0.5)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y - 0.4, 5.5, Math.PI * 1.5, Math.PI * 2.02);
        ctx.stroke();
      } else {
        // hair cap with a little volume
        ctx.fillStyle = kind === "guest" ? "#241A14" : "#2E2018";
        ctx.beginPath();
        ctx.arc(x, y - 0.9, 4.65, Math.PI * 0.98, Math.PI * 2.02);
        ctx.quadraticCurveTo(x + 2, y - 3.4, x - 4.6, y - 0.9);
        ctx.closePath();
        ctx.fill();
      }
      if (kind === "driver") {
        // verified-driver dot on the chest
        ctx.fillStyle = sc.teal;
        ctx.beginPath();
        ctx.arc(x + 3.8, y + 10.4, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    const drawCar = (now: number) => {
      const s = stateRef.current;
      const cx = carX();
      const moving = Math.abs(velocity) > 0.0006;
      const bob = reduced ? 0 : moving ? Math.sin(wheelAngle * 2.2) * 0.55 : Math.sin(now / 900) * 0.35;
      const pitch = reduced ? 0 : Math.max(-0.022, Math.min(0.022, velocity * 1.15));
      const baseY = CAR_Y;

      // headlight beam (behind body, over road)
      const beam = ctx.createLinearGradient(cx - 72, 0, cx - 208, 0);
      beam.addColorStop(0, sc.dark ? "rgba(255,228,178,0.30)" : "rgba(255,228,178,0.08)");
      beam.addColorStop(0.5, sc.dark ? "rgba(255,190,120,0.14)" : "rgba(255,190,120,0.07)");
      beam.addColorStop(1, "rgba(255,190,90,0)");
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(cx - 72, baseY - 22);
      ctx.lineTo(cx - 206, baseY - 34);
      ctx.lineTo(cx - 206, baseY + 6);
      ctx.lineTo(cx - 72, baseY - 11);
      ctx.closePath();
      ctx.fill();
      // beam road pool
      const pool = ctx.createRadialGradient(cx - 128, baseY + 2, 3, cx - 128, baseY + 2, 76);
      pool.addColorStop(0, sc.dark ? "rgba(255,210,130,0.13)" : "rgba(255,210,130,0.05)");
      pool.addColorStop(1, "rgba(255,210,130,0)");
      ctx.fillStyle = pool;
      ctx.beginPath();
      ctx.ellipse(cx - 128, baseY + 2, 76, 9, 0, 0, Math.PI * 2);
      ctx.fill();

      // contact shadow + reflection smear
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.beginPath();
      ctx.ellipse(cx, baseY + 2.5, 76, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,0.55)";
      ctx.beginPath();
      ctx.ellipse(cx, baseY + 1.5, 62, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
      const refl = ctx.createLinearGradient(0, baseY + 4, 0, baseY + 17);
      refl.addColorStop(0, sc.dark ? "rgba(160,190,220,0.13)" : "rgba(40,55,70,0.16)");
      refl.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = refl;
      ctx.beginPath();
      ctx.ellipse(cx, baseY + 9, 64, 7, 0, 0, Math.PI * 2);
      ctx.fill();

      // exhaust wisps while moving
      if (moving && !reduced) {
        for (let i = 0; i < 3; i++) {
          const ph = ((now / 620 + i / 3) % 1 + 1) % 1;
          ctx.globalAlpha = 0.16 * (1 - ph);
          ctx.fillStyle = "#CBD5E1";
          ctx.beginPath();
          ctx.arc(cx + 56 + ph * 20, baseY - 6 - ph * 7, 2 + ph * 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      ctx.save();
      ctx.translate(cx, baseY + bob);
      ctx.rotate(pitch);
      ctx.scale(1.26, 1.4); // compact hero car ~138px wide, taller cabin

      // body silhouette (fastback sedan facing left)
      const body = new Path2D();
      body.moveTo(-54, -8);
      body.quadraticCurveTo(-55, -15, -48, -17.5); // nose
      body.quadraticCurveTo(-38, -19.5, -27, -20.5); // hood
      body.quadraticCurveTo(-18, -31, -6, -33.5); // windshield + roof front
      body.quadraticCurveTo(10, -35, 24, -29); // roof to fastback
      body.quadraticCurveTo(40, -23, 50, -20); // trunk deck
      body.quadraticCurveTo(55, -18.5, 54.5, -11); // rear
      body.quadraticCurveTo(54, -6, 48, -5.5);
      body.lineTo(41, -5.5);
      body.arc(30, -5.5, 11.5, 0, Math.PI, true); // rear arch
      body.lineTo(-19, -5.5);
      body.arc(-30, -5.5, 11.5, 0, Math.PI, true); // front arch
      body.lineTo(-48, -5.5);
      body.quadraticCurveTo(-54, -5.5, -54, -8);
      body.closePath();
      const paint = ctx.createLinearGradient(0, -35, 0, -4);
      const pStops = [0, 0.36, 0.44, 0.82, 1];
      sc.carPaint.forEach((c, i) => paint.addColorStop(pStops[i], c));
      ctx.fillStyle = paint;
      ctx.fill(body);
      ctx.strokeStyle = sc.dark ? "rgba(46,34,26,0.4)" : "rgba(30,38,46,0.45)";
      ctx.lineWidth = 1.05;
      ctx.stroke(body);
      // amber rim light along roofline (dusk) / sky sheen (dawn)
      ctx.strokeStyle = sc.dark ? "rgba(255,170,70,0.55)" : "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(-27, -20.5);
      ctx.quadraticCurveTo(-18, -31, -6, -33.5);
      ctx.quadraticCurveTo(10, -35, 24, -29);
      ctx.quadraticCurveTo(40, -23, 50, -20);
      ctx.stroke();
      // shoulder crease
      ctx.strokeStyle = sc.dark ? "rgba(92,74,56,0.35)" : "rgba(0,0,0,0.5)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-50, -14.6);
      ctx.quadraticCurveTo(0, -17.6, 51, -15.6);
      ctx.stroke();
      ctx.strokeStyle = sc.dark ? "rgba(255,255,255,0.85)" : "rgba(186,220,255,0.55)";
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(-50, -15.7);
      ctx.quadraticCurveTo(0, -18.7, 51, -16.7);
      ctx.stroke();
      // dark side skirt + hairline brand pinstripe
      ctx.fillStyle = "rgba(18,24,30,0.5)";
      roundRect(ctx, -18, -6.4, 36, 1.6, 0.8);
      ctx.fill();
      ctx.fillStyle = "rgba(255,150,5,0.75)";
      roundRect(ctx, -17, -8.1, 34, 1.05, 0.5);
      ctx.fill();
      // door outlines + handles
      ctx.strokeStyle = "rgba(10,16,22,0.35)";
      ctx.lineWidth = 1;
      for (const dx of [-16, 6, 27]) {
        ctx.beginPath();
        ctx.moveTo(dx, -19);
        ctx.lineTo(dx - 1, -7);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(226,232,240,0.75)";
      roundRect(ctx, -9, -17.6, 6.5, 1.7, 0.85); ctx.fill();
      roundRect(ctx, 13, -17.6, 6.5, 1.7, 0.85); ctx.fill();
      // mirror
      ctx.fillStyle = sc.brand;
      roundRect(ctx, -21, -24.5, 6, 4.4, 2);
      ctx.fill();
      ctx.fillStyle = "rgba(190,225,245,0.8)";
      roundRect(ctx, -20.2, -23.8, 3.4, 3, 1.4);
      ctx.fill();

      // cabin glass
      const glass = new Path2D();
      glass.moveTo(-23, -20.8);
      glass.quadraticCurveTo(-15.5, -30, -5, -32);
      glass.quadraticCurveTo(9, -33.2, 21, -27.8);
      glass.quadraticCurveTo(30, -24.5, 35, -21.4);
      glass.lineTo(-23, -20.8);
      glass.closePath();
      const gg = ctx.createLinearGradient(0, -33, 0, -20);
      gg.addColorStop(0, sc.dark ? "#6B5A68" : "#B9D2E2");
      gg.addColorStop(0.55, sc.dark ? "#4A3E52" : "#84A6BC");
      gg.addColorStop(1, sc.dark ? "#332A3E" : "#5C7E96");
      ctx.save();
      ctx.clip(glass);
      ctx.fillStyle = gg;
      ctx.fillRect(-24, -34, 62, 15);
      // interior glow
      const ig = ctx.createRadialGradient(2, -22, 2, 2, -22, 30);
      ig.addColorStop(0, "rgba(255,190,100,0.20)");
      ig.addColorStop(1, "rgba(255,190,100,0)");
      ctx.fillStyle = ig;
      ctx.fillRect(-24, -34, 62, 15);
      // headrests + steering wheel so silhouettes read as people in seats
      ctx.fillStyle = sc.dark ? "#1A2430" : "#3D4E5E";
      roundRect(ctx, -13.5, -29.5, 6, 7, 2.4); ctx.fill();
      roundRect(ctx, 4.5, -29.5, 6, 7, 2.4); ctx.fill();
      ctx.strokeStyle = sc.dark ? "#0F161E" : "#2A3846";
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(-16.5, -22.5, 3.4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-16.5, -22.5);
      ctx.lineTo(-13, -20.8);
      ctx.stroke();
      // passengers: driver front-left, student front, guests rear on arrival
      const elapsed = now - phaseSince;
      const studentAlpha = s.firstName.trim().length >= 2 ? 1 : 0;
      silhouette(-10, -27.6, "driver", 0.97);
      silhouette(
        8, -27.6,
        s.gender === "female" ? "female" : "male",
        studentAlpha,
        reduced ? 0 : now / 340,
      );
      if (s.phase === "instant") {
        silhouette(23, -26.6, "guest", reduced || elapsed > 350 ? 0.92 : 0);
      }
      // diagonal sheen
      ctx.fillStyle = "rgba(255,255,255,0.07)";
      ctx.beginPath();
      ctx.moveTo(-14, -33);
      ctx.lineTo(-4, -33);
      ctx.lineTo(-12, -20);
      ctx.lineTo(-20, -20);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      // B-pillar
      ctx.strokeStyle = sc.carPaint[3];
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(1.5, -32.4);
      ctx.lineTo(1.5, -20.8);
      ctx.stroke();

      // headlight + taillight
      ctx.fillStyle = "#FFF7DE";
      ctx.beginPath();
      ctx.ellipse(-52.5, -14.5, 3.4, 2, -0.25, 0, Math.PI * 2);
      ctx.fill();
      const braking = velocity > 0.0004; // decelerating toward target
      ctx.fillStyle = braking ? "#FF5A4E" : "#E23B30";
      roundRect(ctx, 51.5, -16.5, 3.2, 4.6, 1.4);
      ctx.fill();
      const tailGlow = ctx.createRadialGradient(54, -14, 1, 54, -14, braking ? 17 : 11);
      tailGlow.addColorStop(0, `rgba(239,68,68,${braking ? 0.5 : 0.32})`);
      tailGlow.addColorStop(1, "rgba(239,68,68,0)");
      ctx.fillStyle = tailGlow;
      ctx.beginPath();
      ctx.arc(54, -14, braking ? 17 : 11, 0, Math.PI * 2);
      ctx.fill();
      // plate
      ctx.fillStyle = "rgba(240,244,248,0.92)";
      roundRect(ctx, 46, -10.5, 7.5, 3.6, 0.9);
      ctx.fill();

      ctx.restore();

      // wheels (unsprung: no bob/pitch), scaled with body
      ctx.save();
      ctx.translate(cx, baseY);
      ctx.scale(1.26, 1.4);
      drawWheel(-30, -5.5);
      drawWheel(30, -5.5);
      ctx.restore();

    };

    /* ---------- waiting students at the gate ---------- */
    const drawPerson = (
      x: number, base: number, h: number,
      opts: { hijab?: boolean; coat: string; pants: string; skin: string; bag: string; wave?: number; flip?: boolean },
    ) => {
      const u = h / 44; // unit
      const dir = opts.flip ? -1 : 1;
      // contact shadow
      ctx.fillStyle = "rgba(10,10,14,0.35)";
      ctx.beginPath();
      ctx.ellipse(x, base + 1.5, 9 * u, 2.4 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      // legs + shoes
      ctx.strokeStyle = opts.pants;
      ctx.lineWidth = 3.4 * u;
      ctx.lineCap = "round";
      for (const off of [-2.6, 2.8]) {
        ctx.beginPath();
        ctx.moveTo(x + off * u * 0.6, base - 17 * u);
        ctx.lineTo(x + off * u, base - 1.5 * u);
        ctx.stroke();
      }
      ctx.fillStyle = sc.dark ? "#B9B2A4" : "#EDEAE2";
      for (const off of [-2.6, 2.8]) {
        ctx.beginPath();
        ctx.ellipse(x + off * u + dir * 1.2 * u, base - 0.8 * u, 2.6 * u, 1.3 * u, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      // coat / torso with soft shading + hem
      const coat = ctx.createLinearGradient(x - 7 * u, base - h, x + 7 * u, base - 14 * u);
      coat.addColorStop(0, opts.coat);
      coat.addColorStop(1, "rgba(14,16,22,0.5)");
      ctx.fillStyle = coat;
      ctx.beginPath();
      ctx.moveTo(x - 6.4 * u, base - 15 * u);
      ctx.quadraticCurveTo(x - 7 * u, base - 30 * u, x - 4.6 * u, base - 34.5 * u);
      ctx.quadraticCurveTo(x, base - 37 * u, x + 4.6 * u, base - 34.5 * u);
      ctx.quadraticCurveTo(x + 7 * u, base - 30 * u, x + 6.4 * u, base - 15 * u);
      ctx.quadraticCurveTo(x, base - 12.6 * u, x - 6.4 * u, base - 15 * u);
      ctx.closePath();
      ctx.fill();
      // backpack on the far shoulder
      ctx.fillStyle = opts.bag;
      roundRect(ctx, x + dir * 4.4 * u - 3.4 * u, base - 33 * u, 6.8 * u, 11 * u, 3 * u);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      roundRect(ctx, x + dir * 4.4 * u - 3.4 * u, base - 33 * u, 6.8 * u, 3.4 * u, 1.6 * u);
      ctx.fill();
      // arms: one down, optional wave
      ctx.strokeStyle = opts.coat;
      ctx.lineWidth = 3.2 * u;
      ctx.beginPath();
      ctx.moveTo(x + dir * 5.4 * u, base - 32 * u);
      ctx.quadraticCurveTo(x + dir * 8 * u, base - 25 * u, x + dir * 7.4 * u, base - 18 * u);
      ctx.stroke();
      if (opts.wave !== undefined) {
        const sway = Math.sin(opts.wave) * 2 * u;
        ctx.beginPath();
        ctx.moveTo(x - dir * 5.4 * u, base - 32 * u);
        ctx.quadraticCurveTo(x - dir * 9.5 * u, base - 38 * u, x - dir * 10 * u + sway, base - 44 * u);
        ctx.stroke();
        ctx.fillStyle = opts.skin;
        ctx.beginPath();
        ctx.arc(x - dir * 10 * u + sway, base - 45.4 * u, 2.1 * u, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(x - dir * 5.4 * u, base - 32 * u);
        ctx.quadraticCurveTo(x - dir * 8 * u, base - 25 * u, x - dir * 7.2 * u, base - 18.5 * u);
        ctx.stroke();
      }
      // head (+ hijab drape or hair)
      const hy = base - 40.5 * u;
      if (opts.hijab) {
        ctx.fillStyle = "#7E5570";
        ctx.beginPath();
        ctx.moveTo(x - 5.4 * u, hy + 2 * u);
        ctx.quadraticCurveTo(x - 6 * u, hy + 10 * u, x - 4 * u, hy + 13 * u);
        ctx.lineTo(x + 4 * u, hy + 13 * u);
        ctx.quadraticCurveTo(x + 6 * u, hy + 10 * u, x + 5.4 * u, hy + 2 * u);
        ctx.quadraticCurveTo(x + 5 * u, hy - 6 * u, x, hy - 6.4 * u);
        ctx.quadraticCurveTo(x - 5 * u, hy - 6 * u, x - 5.4 * u, hy + 2 * u);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = opts.skin;
        ctx.beginPath();
        ctx.ellipse(x - dir * 0.5 * u, hy + 0.6 * u, 3.6 * u, 4.2 * u, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = opts.skin;
        ctx.beginPath();
        ctx.arc(x, hy, 4.7 * u, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#2A1D15";
        ctx.beginPath();
        ctx.arc(x, hy - 1 * u, 4.85 * u, Math.PI * 0.98, Math.PI * 2.02);
        ctx.quadraticCurveTo(x + 2 * u, hy - 3.6 * u, x - 4.8 * u, hy - 1 * u);
        ctx.closePath();
        ctx.fill();
      }
      // warm rim light on sun side
      ctx.strokeStyle = "rgba(255,200,140,0.55)";
      ctx.lineWidth = 1.2 * u;
      ctx.beginPath();
      ctx.arc(x, hy, 5 * u, Math.PI * 1.55, Math.PI * 2.02);
      ctx.stroke();
    };

    const drawPeople = (now: number) => {
      // two students waiting by the campus gate, one waving the car down
      drawPerson(364, HORIZON + 2, 58, {
        hijab: true, coat: "#8A5A72", pants: "#33313E", skin: "#E8B48C",
        bag: "#C98A3A", wave: reduced ? 0 : now / 380, flip: true,
      });
      drawPerson(340, HORIZON + 3, 61, {
        coat: "#3E5A78", pants: "#262A33", skin: "#D99E70", bag: "#5A7A5E",
      });
    };

    /* ---------- review bay / confetti / atmosphere ---------- */
    const drawGate = (now: number) => {
      const s = stateRef.current;
      if (!(s.phase === "pending" || (s.phase === "form" && s.progress > 0.8))) return;
      const gx = 92, gy = CAR_Y;
      // soft amber ground halo + slow pulse ring (review bay, not a cage)
      const halo = ctx.createRadialGradient(gx, gy + 3, 4, gx, gy + 3, 84);
      halo.addColorStop(0, sc.dark ? "rgba(255,170,60,0.20)" : "rgba(255,150,5,0.16)");
      halo.addColorStop(1, "rgba(255,150,5,0)");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.ellipse(gx, gy + 3, 84, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      if (!reduced) {
        const ph = ((now / 2200) % 1 + 1) % 1;
        ctx.strokeStyle = sc.warning;
        ctx.globalAlpha = 0.4 * (1 - ph);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(gx, gy + 3, 40 + ph * 42, 6 + ph * 7, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    };

    const drawConfetti = (now: number) => {
      const s = stateRef.current;
      if (s.phase !== "instant" || reduced) return;
      if (!confettiFired && now - phaseSince > 450) {
        confettiFired = true;
        const colors = [sc.brand, "#FFB03A", sc.teal, "#7DD3FC", "#FBBF24"];
        particles = Array.from({ length: 46 }, (_, i) => ({
          x: 48 + (Math.random() - 0.5) * 30,
          y: HORIZON - 74,
          vx: (Math.random() - 0.35) * 3.6,
          vy: -(2.4 + Math.random() * 3.4),
          size: 3.5 + Math.random() * 4.5,
          color: colors[i % colors.length],
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 0.32,
          born: now,
        }));
      }
      particles = particles.filter((p) => now - p.born < 1900);
      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.085;
        p.vx *= 0.99;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.max(0, 1 - (now - p.born) / 1900);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    };

    const drawForeground = () => {
      // out-of-focus foliage framing the bottom corners (depth)
      ctx.fillStyle = sc.dark ? "rgba(12,20,18,0.55)" : "rgba(52,78,58,0.38)";
      for (const [fx, flip] of [[-14, 1], [DW + 14, -1]] as const) {
        for (let i = 0; i < 5; i++) {
          ctx.beginPath();
          ctx.ellipse(
            fx + flip * i * 13,
            DH - 4 - (i % 3) * 7,
            20 - i * 2,
            11 - i,
            flip * 0.5,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    };

    const drawAtmosphere = (now: number) => {
      // warm dust motes
      for (const m of motes) {
        const x = m.x + (reduced ? 0 : Math.sin(now / 2600 * m.sp + m.ph) * 9);
        const y = m.y + (reduced ? 0 : Math.cos(now / 3200 * m.sp + m.ph) * 6);
        ctx.globalAlpha = sc.dark ? 0.16 + 0.14 * Math.sin(now / 800 + m.ph) : 0.10;
        ctx.fillStyle = "#FFB03A";
        ctx.beginPath();
        ctx.arc(x, y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      // fine monochromatic grain
      const gr = rng(2024);
      ctx.fillStyle = sc.dark ? "#FFFFFF" : "#3A2E22";
      for (let i = 0; i < 620; i++) {
        ctx.globalAlpha = 0.016 + gr() * 0.03;
        ctx.fillRect(gr() * DW, 40 + gr() * (DH - 40), 1.15, 1.15);
      }
      ctx.globalAlpha = 1;
      // vignette
      const vg = ctx.createRadialGradient(DW / 2, DH / 2 - 20, DW * 0.42, DW / 2, DH / 2, DW * 0.85);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, sc.dark ? "rgba(4,8,12,0.38)" : "rgba(120,95,60,0.14)");
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, DW, DH);
    };

    function draw(now: number) {
      if (!ctx) return;
      const s = stateRef.current;
      if (s.phase !== lastPhase) {
        lastPhase = s.phase;
        phaseSince = now;
        if (s.phase !== "instant") confettiFired = false;
      }
      ctx.clearRect(-70, 0, DW + 140, DH);
      drawSky(now);
      drawFar();
      drawMid();
      drawCampus(now);
      drawHome(now);
      drawRoad(now);
      drawPeople(now);
      drawGate(now);
      drawCar(now);
      drawConfetti(now);
      drawForeground();
      drawAtmosphere(now);
    }
    repaintRef.current = () => draw(performance.now());

    const frame = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (now - lastDraw < 16) return; // ~60fps cap
      const dt = Math.min(0.05, Math.max(0.001, (now - lastNow) / 1000));
      lastNow = now;
      lastDraw = now;
      const s = stateRef.current;
      const target = s.scrub ?? s.progress;
      if (s.scrub != null) {
        velocity = (target - t) / Math.max(dt, 0.016) * 0.016;
        t = target;
      } else {
        // damped spring: snappy yet weighty, slight settle
        const stiffness = 42;
        const damping = 10.5;
        const force = -stiffness * (t - target) - damping * velocity;
        velocity += force * dt;
        t += velocity * dt;
        if (Math.abs(target - t) < 0.0004 && Math.abs(velocity) < 0.0006) {
          t = target;
          velocity = 0;
        }
      }
      t = Math.max(0, Math.min(1, t));
      const cx = carX();
      const dx = cx - lastCarX;
      wheelAngle += dx / 10.5; // true rolling, no slip
      dashOffset += dx;
      lastCarX = cx;
      draw(now);
    };

    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
      } else if (running && !reduced) {
        lastDraw = 0;
        lastNow = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };

    const themeObserver = new MutationObserver(() => {
      sc = readScene();
      if (reduced) draw(performance.now());
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();
    document.addEventListener("visibilitychange", onVisibility);
    if (!reduced) raf = requestAnimationFrame(frame);
    else draw(performance.now());

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      ro.disconnect();
      themeObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      repaintRef.current = null;
    };
  }, []);

  // Reduced-motion static frame must still track prop changes.
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      repaintRef.current?.();
    }
  }, [progress, scrub, firstName, faculty, gender, phase]);

  return (
    <canvas
      ref={canvasRef}
      className="block h-full w-full"
      role="img"
      aria-label="رسم متحرك: عربية ماشية من الجامعة للبيت وبتقرب مع كل خطوة"
    />
  );
}
