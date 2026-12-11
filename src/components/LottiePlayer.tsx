"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

// DotLottie runtime (69KB raw / 16KB gz) is loaded lazily so it stays out
// of the landing page's initial JS; the caller reserves the exact box
// (h-52 w-52), so there is no layout shift while it arrives.
const DotLottieReact = dynamic(
  () =>
    import("@lottiefiles/dotlottie-react").then((m) => m.DotLottieReact),
  { ssr: false },
);

type LottiePlayerProps = {
  src: string;
  className?: string;
  loop?: boolean;
  autoplay?: boolean;
};

export default function LottiePlayer({
  src,
  className,
  loop = true,
  autoplay = true,
}: LottiePlayerProps) {
  // Reduced-motion: start paused (SSR + first client render agree), then
  // enable autoplay only if the user has not asked for reduced motion.
  // Every other animation in the app already honors this setting; the
  // looping hero was the exception.
  const [motionOk, setMotionOk] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setMotionOk(!query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return (
    <div className={className} aria-hidden="true">
      <DotLottieReact
        key={motionOk ? "animated" : "static"}
        src={src}
        loop={motionOk ? loop : false}
        autoplay={motionOk ? autoplay : false}
        className="h-full w-full"
      />
    </div>
  );
}
