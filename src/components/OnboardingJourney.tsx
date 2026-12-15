"use client";

import { useEffect, useRef } from "react";

/**
 * OnboardingJourney — the living canvas hero for onboarding (Taha
 * 2026-12-15: beautiful/ideal, everything interactive, animated, canvas;
 * designed with Gemini 3.1 Pro over multiple rounds, not first result).
 *
 * A stylized route from جامعة هليوبوليس (right, RTL start) to البيت
 * (left). The car physically drives along it as the student answers:
 * name -> nameplate + driver seat lights; faculty -> badge + sonar ping;
 * gender -> ring colour; ID -> checkpoint gate; finish -> arrival +
 * seats fill + confetti (Google instant) or an honest amber review gate
 * (email path, no confetti, no false promise).
 *
 * Pure projection of props. Colours read from the theme tokens so dark
 * and light both work; re-reads on data-theme change. rAF pauses when
 * the tab is hidden; prefers-reduced-motion renders one static frame.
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

type Palette = {
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  brand: string;
  teal: string;
  text: string;
  muted: string;
  warning: string;
  ink: string;
};

function readPalette(): Palette {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) =>
    cs.getPropertyValue(name).trim() || fallback;
  return {
    bg: v("--fs-bg", "#12181A"),
    surface: v("--fs-surface", "#1A2326"),
    surfaceAlt: v("--fs-surface-alt", "#232F33"),
    border: v("--fs-border", "#2F3F44"),
    brand: v("--fs-brand", "#FF9605"),
    teal: v("--fs-teal", "#34D399"),
    text: v("--fs-text", "#F2F6F7"),
    muted: v("--fs-text-muted", "#9BAEB3"),
    warning: v("--fs-warning", "#FBBF24"),
    ink: v("--fs-ink", "#171717"),
  };
}

type Pt = { x: number; y: number };

function bezier(p: Pt[], t: number): Pt {
  const u = 1 - t;
  return {
    x:
      u * u * u * p[0].x +
      3 * u * u * t * p[1].x +
      3 * u * t * t * p[2].x +
      t * t * t * p[3].x,
    y:
      u * u * u * p[0].y +
      3 * u * u * t * p[1].y +
      3 * u * t * t * p[2].y +
      t * t * t * p[3].y,
  };
}

function bezierAngle(p: Pt[], t: number): number {
  const a = bezier(p, Math.max(0, t - 0.01));
  const b = bezier(p, Math.min(1, t + 0.01));
  return Math.atan2(b.y - a.y, b.x - a.x);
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
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  rot: number;
  vr: number;
  born: number;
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
  const stateRef = useRef({
    progress,
    scrub,
    firstName,
    faculty,
    gender,
    phase,
  });
  stateRef.current = { progress, scrub, firstName, faculty, gender, phase };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    let palette = readPalette();
    let width = 0;
    let height = 0;
    let raf = 0;
    let running = true;
    let t = reduced ? stateRef.current.progress : 0.04;
    let velocity = 0;
    let phaseSince = performance.now();
    let lastPhase = stateRef.current.phase;
    let particles: Particle[] = [];
    let confettiFired = false;
    let lastDraw = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(280, rect.width);
      height = Math.max(120, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reduced) draw(performance.now());
    };

    const route = (): Pt[] => [
      { x: width - 54, y: height - 72 },
      { x: width * 0.63, y: height - 44 },
      { x: width * 0.37, y: 46 },
      { x: 54, y: 64 },
    ];

    const drawPin = (
      x: number,
      y: number,
      color: string,
      label: string,
      kind: "campus" | "home",
    ) => {
      ctx.save();
      // halo
      ctx.beginPath();
      ctx.arc(x, y, 21, 0, Math.PI * 2);
      ctx.fillStyle = color + "2E";
      ctx.fill();
      // pin body
      ctx.beginPath();
      ctx.arc(x, y, 15, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = palette.surface;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      // glyph
      ctx.fillStyle = palette.ink;
      ctx.strokeStyle = palette.ink;
      if (kind === "home") {
        ctx.beginPath();
        ctx.moveTo(x - 6.5, y + 1);
        ctx.lineTo(x, y - 6);
        ctx.lineTo(x + 6.5, y + 1);
        ctx.lineTo(x + 4.5, y + 1);
        ctx.lineTo(x + 4.5, y + 6);
        ctx.lineTo(x - 4.5, y + 6);
        ctx.lineTo(x - 4.5, y + 1);
        ctx.closePath();
        ctx.fill();
      } else {
        // graduation cap: diamond + tassel
        ctx.beginPath();
        ctx.moveTo(x - 8, y - 1);
        ctx.lineTo(x, y - 5.5);
        ctx.lineTo(x + 8, y - 1);
        ctx.lineTo(x, y + 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x - 4, y + 1.5);
        ctx.quadraticCurveTo(x, y + 6, x + 4, y + 1.5);
        ctx.lineTo(x + 4, y + 4.5);
        ctx.quadraticCurveTo(x, y + 8.5, x - 4, y + 4.5);
        ctx.closePath();
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x + 8, y - 1);
        ctx.lineTo(x + 8, y + 4);
        ctx.stroke();
      }
      // label
      ctx.font = "800 11.5px 'Playpen Sans', system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillStyle = palette.muted;
      ctx.fillText(label, x, y + 34);
      ctx.restore();
    };

    const drawCar = (now: number) => {
      const s = stateRef.current;
      const pts = route();
      const pos = bezier(pts, t);
      const angle = bezierAngle(pts, t);
      const bob = reduced ? 0 : Math.sin(now / 520) * 0.8;
      const ringColor = s.gender === "female" ? palette.teal : palette.brand;

      // sonar rings
      if (!reduced && s.phase === "form") {
        for (let i = 0; i < 2; i++) {
          const ph = ((now / 1600 + i * 0.5) % 1 + 1) % 1;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y + bob, 18 + ph * 30, 0, Math.PI * 2);
          ctx.strokeStyle = ringColor;
          ctx.globalAlpha = 0.34 * (1 - ph);
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }

      ctx.save();
      ctx.translate(pos.x, pos.y + bob);
      ctx.rotate(angle);

      // headlight cone
      const cone = ctx.createLinearGradient(24, 0, 74, 0);
      cone.addColorStop(0, "rgba(255,214,102,0.30)");
      cone.addColorStop(1, "rgba(255,214,102,0)");
      ctx.fillStyle = cone;
      ctx.beginPath();
      ctx.moveTo(24, -7);
      ctx.lineTo(76, -20);
      ctx.lineTo(76, 20);
      ctx.lineTo(24, 7);
      ctx.closePath();
      ctx.fill();

      // shadow
      ctx.beginPath();
      ctx.ellipse(0, 13, 27, 7, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fill();

      // wheels
      ctx.fillStyle = palette.ink;
      for (const [wx, wy] of [
        [15, -14],
        [15, 10],
        [-17, -14],
        [-17, 10],
      ] as const) {
        roundRect(ctx, wx, wy, 11, 5, 2.5);
        ctx.fill();
      }

      // body
      const bodyGrad = ctx.createLinearGradient(-28, -15, 28, 15);
      bodyGrad.addColorStop(0, "#FFB03A");
      bodyGrad.addColorStop(0.55, palette.brand);
      bodyGrad.addColorStop(1, "#FF8F06");
      roundRect(ctx, -28, -15, 56, 30, 13);
      ctx.fillStyle = bodyGrad;
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // cabin glass
      roundRect(ctx, -14, -11.5, 27, 23, 9);
      ctx.fillStyle = "#16211F";
      ctx.fill();
      // windshield sheen
      ctx.beginPath();
      ctx.moveTo(4, -11);
      ctx.lineTo(13, -11);
      ctx.lineTo(6, 11);
      ctx.lineTo(-1, 11);
      ctx.closePath();
      ctx.fillStyle = "rgba(255,255,255,0.14)";
      ctx.fill();

      // seat dots: driver front-right (RTL), then fill on arrival
      const elapsed = now - phaseSince;
      const seats: Array<{ x: number; y: number; filled: boolean }> = [
        { x: 5, y: -5.5, filled: s.firstName.trim().length >= 2 },
        {
          x: 5,
          y: 5.5,
          filled: s.phase === "instant" && (reduced || elapsed > 250),
        },
        {
          x: -7,
          y: -5.5,
          filled: s.phase === "instant" && (reduced || elapsed > 450),
        },
        {
          x: -7,
          y: 5.5,
          filled: s.phase === "instant" && (reduced || elapsed > 650),
        },
      ];
      for (const seat of seats) {
        ctx.beginPath();
        ctx.arc(seat.x, seat.y, 3.6, 0, Math.PI * 2);
        if (seat.filled) {
          ctx.fillStyle = palette.teal;
          ctx.fill();
        } else {
          ctx.strokeStyle = "rgba(255,255,255,0.55)";
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
      }

      // headlights + taillights
      ctx.fillStyle = "#FFE9A8";
      ctx.beginPath();
      ctx.arc(26.5, -8, 2.6, 0, Math.PI * 2);
      ctx.arc(26.5, 8, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#F87171";
      ctx.beginPath();
      ctx.arc(-26.5, -8, 2.2, 0, Math.PI * 2);
      ctx.arc(-26.5, 8, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // faculty badge (screen-space, rear-top of car)
      if (s.faculty) {
        const bx = pos.x + 24;
        const by = pos.y + bob - 22;
        ctx.beginPath();
        ctx.arc(bx, by, 10.5, 0, Math.PI * 2);
        ctx.fillStyle = palette.teal;
        ctx.fill();
        ctx.strokeStyle = palette.surface;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = "#FFFFFF";
        ctx.font = "900 11px 'Playpen Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(s.faculty.slice(0, 1), bx, by + 0.5);
        ctx.textBaseline = "alphabetic";
      }

      // nameplate pill
      const name = s.firstName.trim();
      if (name.length >= 2) {
        const label = `رحلة ${name.split(/\s+/)[0]}`;
        ctx.font = "800 12px 'Playpen Sans', system-ui, sans-serif";
        const w = ctx.measureText(label).width + 22;
        const px = Math.min(
          Math.max(pos.x - w / 2, 6),
          width - w - 6,
        );
        const py = Math.max(46, pos.y + bob - 52);
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([2.5, 3]);
        ctx.beginPath();
        ctx.moveTo(pos.x, py + 24);
        ctx.lineTo(pos.x, pos.y + bob - 18);
        ctx.stroke();
        ctx.setLineDash([]);
        roundRect(ctx, px, py, w, 24, 12);
        ctx.fillStyle = palette.surface;
        ctx.fill();
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px + w - 11, py + 12, 3.4, 0, Math.PI * 2);
        ctx.fillStyle = palette.teal;
        ctx.fill();
        ctx.fillStyle = palette.text;
        ctx.textAlign = "center";
        ctx.fillText(label, px + w / 2 - 5, py + 16.5);
      }
    };

    const draw = (now: number) => {
      const s = stateRef.current;
      if (s.phase !== lastPhase) {
        lastPhase = s.phase;
        phaseSince = now;
        if (s.phase !== "instant") confettiFired = false;
      }
      ctx.clearRect(0, 0, width, height);

      // dotted ground grid
      ctx.fillStyle = palette.border;
      ctx.globalAlpha = 0.5;
      for (let gx = 18; gx < width; gx += 26) {
        for (let gy = 16; gy < height; gy += 26) {
          ctx.beginPath();
          ctx.arc(gx, gy, 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // faint topographic contours for atmosphere
      ctx.strokeStyle = palette.border;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 1.2;
      for (const [cx, cy, r] of [
        [width * 0.82, height * 0.16, 46],
        [width * 0.82, height * 0.16, 78],
        [width * 0.14, height * 0.86, 52],
        [width * 0.14, height * 0.86, 86],
      ] as const) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      const pts = route();
      const trace = (upto: number) => {
        ctx.beginPath();
        const steps = 64;
        for (let i = 0; i <= steps; i++) {
          const tt = (i / steps) * upto;
          const p = bezier(pts, tt);
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
      };

      // road ribbon with kerb casing
      ctx.lineCap = "round";
      trace(1);
      ctx.strokeStyle = palette.border;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 44;
      ctx.stroke();
      ctx.globalAlpha = 1;
      trace(1);
      ctx.strokeStyle = palette.surfaceAlt;
      ctx.lineWidth = 38;
      ctx.stroke();
      // center dashes
      trace(1);
      ctx.strokeStyle = palette.muted;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 9]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      // completed glow line
      if (t > 0.015) {
        const grad = ctx.createLinearGradient(width, height, 0, 0);
        grad.addColorStop(0, palette.brand);
        grad.addColorStop(1, palette.teal);
        trace(t);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 5;
        ctx.stroke();
      }

      // milestone dots
      for (const mt of [0.3, 0.55, 0.8]) {
        const p = bezier(pts, mt);
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = t >= mt ? palette.teal : palette.surface;
        ctx.fill();
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // review gate (email path): amber arch near home
      if (s.phase === "pending" || (s.phase === "form" && s.progress > 0.8)) {
        const gp = bezier(pts, 0.9);
        const pulse = reduced ? 0.75 : 0.6 + Math.sin(now / 380) * 0.25;
        ctx.save();
        ctx.translate(gp.x, gp.y);
        ctx.strokeStyle = palette.warning;
        ctx.globalAlpha = pulse;
        ctx.lineWidth = 3.4;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(-13, 14);
        ctx.lineTo(-13, -8);
        ctx.quadraticCurveTo(0, -20, 13, -8);
        ctx.lineTo(13, 14);
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.font = "800 11px 'Playpen Sans', system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillStyle = palette.warning;
        ctx.fillText("المراجعة", 0, -26);
        ctx.restore();
      }

      for (const [gx, gy, gc] of [
        [pts[0].x, pts[0].y, palette.brand],
        [pts[3].x, pts[3].y, palette.teal],
      ] as const) {
        const glow = ctx.createRadialGradient(gx, gy, 4, gx, gy, 74);
        glow.addColorStop(0, gc + "30");
        glow.addColorStop(1, gc + "00");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(gx, gy, 74, 0, Math.PI * 2);
        ctx.fill();
      }
      drawPin(pts[0].x, pts[0].y, palette.brand, "الجامعة", "campus");
      drawPin(pts[3].x, pts[3].y, palette.teal, "البيت", "home");
      drawCar(now);

      // confetti (instant activation only)
      if (s.phase === "instant" && !reduced) {
        if (!confettiFired && now - phaseSince > 500) {
          confettiFired = true;
          const home = pts[3];
          const colors = [palette.brand, "#FFB03A", palette.teal, "#7DD3FC"];
          particles = Array.from({ length: 42 }, (_, i) => ({
            x: home.x + 30,
            y: home.y - 6,
            vx: (Math.random() - 0.25) * 3.4,
            vy: -(2.2 + Math.random() * 3.2),
            size: 3.5 + Math.random() * 4,
            color: colors[i % colors.length],
            rot: Math.random() * Math.PI,
            vr: (Math.random() - 0.5) * 0.3,
            born: now,
          }));
        }
        particles = particles.filter((p) => now - p.born < 1700);
        for (const p of particles) {
          p.x += p.vx;
          p.y += p.vy;
          p.vy += 0.085;
          p.rot += p.vr;
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.globalAlpha = Math.max(0, 1 - (now - p.born) / 1700);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      }
    };

    const frame = (now: number) => {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      // ~40fps is plenty for rings/bob and saves battery.
      if (now - lastDraw < 24) return;
      lastDraw = now;
      const s = stateRef.current;
      const target = s.scrub ?? s.progress;
      if (s.scrub != null) {
        t = target;
        velocity = 0;
      } else {
        // critically-damped-ish spring
        const stiffness = 0.045;
        const damping = 0.78;
        velocity = (velocity + (target - t) * stiffness) * damping;
        t += velocity;
        if (Math.abs(target - t) < 0.0004 && Math.abs(velocity) < 0.0004) {
          t = target;
          velocity = 0;
        }
      }
      draw(now);
    };

    const onVisibility = () => {
      if (document.hidden) {
        cancelAnimationFrame(raf);
      } else if (running && !reduced) {
        lastDraw = 0;
        raf = requestAnimationFrame(frame);
      }
    };

    const themeObserver = new MutationObserver(() => {
      palette = readPalette();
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
    };
  }, []);

  // Reduced-motion / prop changes need a repaint; the rAF loop covers the
  // animated path, this covers the static one.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // The main effect draws on resize/theme; nudge a resize repaint.
      canvas.dispatchEvent(new Event("resize"));
    }
  }, [progress, firstName, faculty, gender, phase]);

  return (
    <canvas
      ref={canvasRef}
      className="block h-full w-full"
      role="img"
      aria-label="رسم متحرك: عربية ماشية من الجامعة للبيت وبتقرب مع كل خطوة"
    />
  );
}
