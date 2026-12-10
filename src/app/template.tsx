"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

/** Soft page transition on every navigation. Deliberately a short tween
 * that never takes opacity to 0 — content must stay readable even on slow
 * phones (an external audit caught the old spring leaving the landing
 * near-invisible for seconds on a throttled CPU). */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0.4, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "tween", duration: 0.18, ease: "easeOut" }}
    >
      {children}
    </motion.div>
  );
}
