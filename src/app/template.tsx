"use client";

import { motion } from "motion/react";
import type { ReactNode } from "react";

/** Soft page transition on every navigation (spring, transform+opacity). */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: "spring", stiffness: 260, damping: 30 }}
    >
      {children}
    </motion.div>
  );
}
