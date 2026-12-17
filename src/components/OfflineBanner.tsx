"use client";

import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { OFFLINE_BANNER_TEXT, isOffline } from "@/lib/offline";

// Issue #812: persistent offline banner in the app shell, between the
// header and #app-scroll. It is a plain flex child (shrink-0) of the
// h-svh shell column, so appearing/disappearing only resizes the
// scroller — header, bottom nav, and safe areas never move. No
// animation at all, so reduced-motion is respected by construction.
// role="status" announces it politely; reconnecting removes it with no
// reload, and the action the student was attempting can be retried
// in place.
export default function OfflineBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(isOffline());
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex shrink-0 items-center justify-center gap-2 border-b border-[var(--fs-amber-border)] bg-[var(--fs-amber-bg)] px-4 py-2 text-center text-sm font-bold leading-6 text-[var(--fs-amber-text)]"
    >
      <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{OFFLINE_BANNER_TEXT}</span>
    </div>
  );
}
