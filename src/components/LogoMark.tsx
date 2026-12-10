"use client";

import { DotLottieReact } from "@lottiefiles/dotlottie-react";
import type { DotLottie } from "@lottiefiles/dotlottie-web";
import { useMotionValueEvent, useScroll } from "motion/react";
import { useEffect, useRef } from "react";

type LogoMarkProps = {
  className?: string;
  /**
   * "scroll": the animation is scrubbed by page scroll only (Taha's order —
   * it never autoplays). "still": a single resting frame (splash screens).
   */
  variant?: "scroll" | "still";
  /**
   * The emblem occupies only the centre of the artwork (the rest is orbits
   * and sparkles), so small placements oversize the player and clip to the
   * emblem to keep its hairline strokes legible.
   */
  zoom?: number;
};

export default function LogoMark({
  className,
  variant = "still",
  zoom = 1,
}: LogoMarkProps) {
  const playerRef = useRef<DotLottie | null>(null);
  const { scrollYProgress } = useScroll();

  const applyFrame = (fraction: number) => {
    const player = playerRef.current;
    if (!player) return;
    const total = player.totalFrames;
    if (!total) return;
    player.setFrame(Math.round(fraction * (total - 1)));
  };

  useMotionValueEvent(scrollYProgress, "change", (value) => {
    if (variant === "scroll") applyFrame(value);
  });

  useEffect(() => {
    // Apply the resting frame once the animation data has loaded.
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const player = playerRef.current;
      if (player && player.totalFrames) {
        applyFrame(variant === "scroll" ? scrollYProgress.get() : 0.5);
        window.clearInterval(timer);
      } else if (tries > 40) {
        window.clearInterval(timer);
      }
    }, 100);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant]);

  return (
    <span
      className={`flex items-center justify-center overflow-hidden ${className ?? ""}`}
    >
      <span
        className="block shrink-0"
        style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}
      >
        <DotLottieReact
          src="/lottie/logo.json"
          autoplay={false}
          loop={false}
          className="h-full w-full"
          dotLottieRefCallback={(instance) => {
            playerRef.current = instance;
          }}
        />
      </span>
    </span>
  );
}
