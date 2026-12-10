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
};

export default function LogoMark({ className, variant = "still" }: LogoMarkProps) {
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
    <DotLottieReact
      src="/lottie/logo.json"
      autoplay={false}
      loop={false}
      className={className}
      dotLottieRefCallback={(instance) => {
        playerRef.current = instance;
      }}
    />
  );
}
