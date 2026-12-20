"use client";

import { motion, useScroll, useSpring } from "motion/react";
import { useEffect, useRef } from "react";

/** Thin gradient progress bar tracking the app shell's internal scroller
 * (#app-scroll) — the window itself no longer scrolls. */
export default function ScrollProgress() {
  const containerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    containerRef.current = document.getElementById("app-scroll");
  }, []);

  const { scrollYProgress } = useScroll({ container: containerRef });
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 26,
    mass: 0.4,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed inset-x-0 top-[env(safe-area-inset-top)] z-[60] h-[3px] origin-right bg-gradient-to-l from-[var(--fs-brand)] to-[var(--fs-accent)]"
    />
  );
}
