"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Scroll-triggered reveal (scroll-experience skill, applied the lightweight
 * way): content is fully visible without JS and for reduced-motion users;
 * with JS it fades/slides in once when it enters the viewport. Only
 * transform + opacity animate, and the observer disconnects after firing.
 */
export default function Reveal({
  children,
  delay = 0,
}: {
  children: ReactNode;
  delay?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setVisible(true);
      return;
    }

    setArmed(true);

    // Safety net: never let content stay hidden if the observer is slow or
    // never fires (throttled CPUs, tall above-the-fold blocks).
    const safety = window.setTimeout(() => setVisible(true), 900);

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
          }
        }
      },
      { threshold: 0.1, rootMargin: "0px 0px -32px 0px" },
    );

    observer.observe(el);
    return () => {
      window.clearTimeout(safety);
      observer.disconnect();
    };
  }, []);

  const hidden = armed && !visible;

  return (
    <div
      ref={ref}
      style={{
        opacity: hidden ? 0 : 1,
        transform: hidden ? "translateY(26px) scale(0.985)" : "translateY(0) scale(1)",
        transition: `opacity 500ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(delay, 150)}ms, transform 500ms cubic-bezier(0.22, 1, 0.36, 1) ${Math.min(delay, 150)}ms`,
      }}
    >
      {children}
    </div>
  );
}
