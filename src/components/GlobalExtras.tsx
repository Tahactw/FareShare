"use client";

// Non-first-paint global components, lazy-loaded out of every
// route's initial JS (issue #947): install prompt, push manager,
// scroll progress, smooth scroll, and the PWA update notice. None
// of these render anything the first paint needs; they mount right
// after hydration from their own chunks.
import dynamic from "next/dynamic";
import { Suspense } from "react";

const InstallManager = dynamic(
  () => import("@/components/InstallApp").then((m) => m.InstallManager),
  { ssr: false },
);
const PushManager = dynamic(
  () => import("@/components/PushNotifications").then((m) => m.PushManager),
  { ssr: false },
);
const ScrollProgress = dynamic(() => import("@/components/ScrollProgress"), {
  ssr: false,
});
const SmoothScroll = dynamic(() => import("@/components/SmoothScroll"), {
  ssr: false,
});
const PwaUpdateNotice = dynamic(
  () => import("@/components/PwaUpdateNotice"),
  { ssr: false },
);

export default function GlobalExtras() {
  return (
    <>
      <InstallManager />
      <PushManager />
      <Suspense fallback={null}>
        <SmoothScroll />
      </Suspense>
      <ScrollProgress />
      <PwaUpdateNotice />
    </>
  );
}
