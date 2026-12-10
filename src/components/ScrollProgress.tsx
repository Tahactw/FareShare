"use client";

import { motion, useScroll, useSpring } from "motion/react";

/** Thin gradient progress bar tracking page scroll (transform-only). */
export default function ScrollProgress() {
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 120,
    damping: 26,
    mass: 0.4,
  });

  return (
    <motion.div
      aria-hidden="true"
      style={{ scaleX }}
      className="fixed inset-x-0 top-0 z-[60] h-[3px] origin-right bg-gradient-to-l from-[#FF9605] to-[#FFB03A]"
    />
  );
}
