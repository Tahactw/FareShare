"use client";

import { motion, useScroll, useTransform } from "motion/react";

/**
 * Hero decorative layers with scroll parallax (scroll-experience skill:
 * background 0.2x, floating 1.2x). Transform-only, springs via useScroll.
 */
export default function HeroDecor() {
  const { scrollY } = useScroll();
  const ySlow = useTransform(scrollY, [0, 500], [0, 55]);
  const yFast = useTransform(scrollY, [0, 500], [0, -35]);
  const yRing = useTransform(scrollY, [0, 500], [0, 90]);

  return (
    <>
      <motion.div
        aria-hidden="true"
        style={{ y: ySlow }}
        className="pointer-events-none absolute -left-16 -top-20 h-56 w-56 rounded-full bg-white/10"
      />
      <motion.div
        aria-hidden="true"
        style={{ y: yFast }}
        className="pointer-events-none absolute -bottom-24 -right-10 h-64 w-64 rounded-full bg-[#8B5CF6]/20"
      />
      <motion.div
        aria-hidden="true"
        style={{ y: yRing }}
        className="pointer-events-none absolute left-1/3 top-6 h-20 w-20 rounded-full border-[10px] border-white/10"
      />
    </>
  );
}
