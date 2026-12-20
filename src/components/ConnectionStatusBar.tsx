"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Wifi, WifiOff } from "lucide-react";
import {
  BACK_MESSAGE_MS,
  OFFLINE_DEBOUNCE_MS,
  nextConnectionState,
  type ConnectionBarState,
} from "@/lib/connection-status";

/**
 * Global connection-status bar (issue #941).
 *
 * A slim floating pill just under the header: it never pushes content
 * (no layout jump), never covers the header or BottomNav, and is
 * pointer-events-none so it cannot block taps on what is beneath it.
 * Drops are debounced (a sub-600ms blip shows nothing, a real drop
 * shows within a second); the return swaps to a short «رجع النت» that
 * dismisses itself. On reconnect we also router.refresh() so server
 * data revalidates in place — client listeners (NotificationsBell,
 * useUserRole, auth invalidation) already refetch on the native
 * `online` event. The error page keeps its own consistent offline copy.
 */
export default function ConnectionStatusBar() {
  const router = useRouter();
  const [state, setState] = useState<ConnectionBarState>("hidden");
  const stateRef = useRef<ConnectionBarState>("hidden");
  const offlineTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRefreshAt = useRef(0);

  useEffect(() => {
    const apply = (event: Parameters<typeof nextConnectionState>[1]) => {
      const next = nextConnectionState(stateRef.current, event);
      stateRef.current = next;
      setState(next);
      return next;
    };
    const clearOfflineTimer = () => {
      if (offlineTimer.current) clearTimeout(offlineTimer.current);
      offlineTimer.current = null;
    };
    const clearBackTimer = () => {
      if (backTimer.current) clearTimeout(backTimer.current);
      backTimer.current = null;
    };
    const scheduleBackExpiry = () => {
      clearBackTimer();
      backTimer.current = setTimeout(() => apply("back-expired"), BACK_MESSAGE_MS);
    };

    // Initial sync after hydration only — no flash when online, and an
    // honest offline bar when the app opens without a connection.
    apply(navigator.onLine ? "initial-online" : "initial-offline");

    const onOffline = () => {
      // Debounce: only announce if still offline when the window ends,
      // so rapid flapping never flickers the bar.
      clearOfflineTimer();
      offlineTimer.current = setTimeout(() => {
        if (!navigator.onLine) {
          clearBackTimer();
          apply("went-offline");
        }
      }, OFFLINE_DEBOUNCE_MS);
    };
    const onOnline = () => {
      clearOfflineTimer();
      const was = stateRef.current;
      const next = apply("went-online");
      if (next === "back") {
        scheduleBackExpiry();
        // Refresh visible server data without reloading the page; only
        // on a real return from a shown offline state, not on repeats.
        if (was === "offline" && Date.now() - lastRefreshAt.current > 5000) {
          lastRefreshAt.current = Date.now();
          try {
            router.refresh();
          } catch {
            // Refresh is best-effort; the bar itself must never throw.
          }
        }
      }
    };

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      clearOfflineTimer();
      clearBackTimer();
    };
  }, [router]);

  const visible = state !== "hidden";
  const offline = state === "offline";

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(4.25rem+env(safe-area-inset-top))] z-30 flex justify-center px-4"
    >
      <div
        aria-hidden={!visible}
        className={`flex max-w-full items-center gap-2 rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface)] px-4 py-2 text-[13px] font-bold text-[var(--fs-text)] shadow-lg motion-safe:transition-all motion-safe:duration-300 ${
          visible
            ? "translate-y-0 opacity-100"
            : "invisible -translate-y-2 opacity-0"
        }`}
      >
        {visible ? (
          offline ? (
            <>
              <WifiOff className="h-4 w-4 shrink-0 text-[var(--fs-warning)]" aria-hidden="true" />
              <span>مفيش نت دلوقتي — هنكمّل أول ما يرجع</span>
            </>
          ) : (
            <>
              <Wifi className="h-4 w-4 shrink-0 text-[var(--fs-success)]" aria-hidden="true" />
              <span>رجع النت</span>
            </>
          )
        ) : null}
      </div>
    </div>
  );
}
