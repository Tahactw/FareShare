"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import Lenis from "lenis";

/**
 * Buttery smooth scrolling (Lenis — the scroll-experience skill's pick for
 * "smooth scroll only"). Desktop wheel scrolling is smoothed; touch keeps
 * the phone's native momentum (Lenis default), and the whole thing is
 * skipped for reduced-motion users. The app shell scrolls inside
 * #app-scroll (the window never scrolls, so the bottom bar cannot jump),
 * so Lenis wraps that container; it re-inits on navigation because the
 * template remounts the content node.
 */
export default function SmoothScroll() {
  const pathname = usePathname();

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }
    const wrapper = document.getElementById("app-scroll");
    const content = wrapper?.firstElementChild as HTMLElement | null;
    if (!wrapper || !content) return;

    const lenis = new Lenis({
      wrapper,
      content,
      lerp: 0.11,
      wheelMultiplier: 1,
    });
    let raf = 0;
    const loop = (time: number) => {
      lenis.raf(time);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      lenis.destroy();
    };
  }, [pathname]);

  return null;
}
