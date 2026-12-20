"use client";

// Pull-to-refresh + freshness for the ride lists (issue #814).
//
// One coordinator per list owns every fetch of that list — the initial
// load, the silent timer, the pull gesture, and the refresh button —
// so manual and automatic refreshes can never race or stack: a second
// request while one is in flight joins the running fetch instead of
// starting a duplicate. Freshness is stamped only when a fetch reports
// success, so a failed refresh never claims the list is fresh, and a
// manual refresh runs the list's silent path, so existing content
// stays on screen with no skeleton flash over it.

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  createRefreshGate,
  freshnessLabel,
  pullArmed,
  pullDistance,
  PULL_THRESHOLD_PX,
} from "@/lib/pull-to-refresh";

export type RefreshMode = "initial" | "silent" | "manual";

/**
 * The list's fetch. Resolve true only when fresh data actually landed,
 * false when the fetch failed, and null when there was nothing to
 * fetch (preview data, signed out, a terminal state) — null neither
 * stamps freshness nor reports a failure.
 */
export type RefreshFetcher = (mode: RefreshMode) => Promise<boolean | null>;

export function usePullToRefresh({
  onRefresh,
  enabled = true,
}: {
  onRefresh: RefreshFetcher;
  /** Gates the pull gesture only; timers/button may still refresh. */
  enabled?: boolean;
}) {
  const [refreshing, setRefreshing] = useState(false);
  const [pull, setPull] = useState(0);
  const [lastSuccessAt, setLastSuccessAt] = useState<number | null>(null);
  const [manualFailed, setManualFailed] = useState(false);

  const fetcherRef = useRef(onRefresh);
  useEffect(() => {
    fetcherRef.current = onRefresh;
  }, [onRefresh]);

  const gateRef = useRef(createRefreshGate());
  const inFlightRef = useRef<Promise<boolean | null> | null>(null);
  const queuedInitialRef = useRef<Promise<boolean> | null>(null);
  const runRef = useRef<(mode: RefreshMode) => Promise<boolean>>(
    async () => false,
  );
  // Bumped when the list's identity/context changes (account switch,
  // hub <-> browse) so a fetch started for the old context can never
  // stamp freshness onto the new one.
  const generationRef = useRef(0);
  const failTimerRef = useRef<number | null>(null);

  const run = useCallback(async (mode: RefreshMode): Promise<boolean> => {
    const manual = mode === "manual";
    const runGeneration = generationRef.current;
    if (manual) {
      setRefreshing(true);
      setManualFailed(false);
      if (failTimerRef.current !== null) {
        window.clearTimeout(failTimerRef.current);
        failTimerRef.current = null;
      }
    }
    // An initial load means the context changed (profile resolved,
    // account switched, route mode flipped): joining a fetch started
    // for the old context could commit its data and never refetch.
    // Queue one coalesced refetch behind the running flight instead.
    // Silent ticks and manual pulls join the flight — that data is
    // landing anyway, so a duplicate would only stack requests.
    if (mode === "initial" && inFlightRef.current) {
      if (!queuedInitialRef.current) {
        queuedInitialRef.current = inFlightRef.current.then(() => {
          queuedInitialRef.current = null;
          return runRef.current("initial");
        });
      }
      return queuedInitialRef.current;
    }
    try {
      let flight = inFlightRef.current;
      if (!flight) {
        const token = gateRef.current.tryAcquire();
        if (!token) {
          // Gate held without a joinable flight should not happen;
          // treat as already-refreshing rather than stacking.
          return false;
        }
        const generation = generationRef.current;
        flight = (async () => {
          try {
            return await fetcherRef.current(mode);
          } catch {
            return false;
          } finally {
            gateRef.current.release(token);
            if (inFlightRef.current === flight) inFlightRef.current = null;
          }
        })();
        inFlightRef.current = flight;
        // Only the fetch owner stamps freshness/failure, and only for
        // the context it started in. A manual pull that joins a silent
        // fetch still surfaces that fetch's failure.
        void flight.then((result) => {
          if (generation !== generationRef.current) return;
          if (result === true) {
            setLastSuccessAt(Date.now());
            setManualFailed(false);
          }
        });
      }
      const result = await flight;
      if (manual && result === false && runGeneration === generationRef.current) {
        setManualFailed(true);
        failTimerRef.current = window.setTimeout(() => {
          setManualFailed(false);
          failTimerRef.current = null;
        }, 5000);
      }
      // Propagate failure so the shared poller (#939) backs off;
      // null (nothing to fetch) is not a failure.
      return result !== false;
    } finally {
      if (manual) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    runRef.current = run;
  }, [run]);

  const refresh = useCallback(() => run("manual"), [run]);
  const refreshSilently = useCallback(() => run("silent"), [run]);
  const refreshInitial = useCallback(() => run("initial"), [run]);

  const resetFreshness = useCallback(() => {
    generationRef.current += 1;
    setLastSuccessAt(null);
    setManualFailed(false);
  }, []);

  // Pull gesture on the internal #app-scroll scroller (the window
  // never scrolls in this shell). Only a downward pull that starts at
  // the very top counts; anything else is ordinary scrolling.
  const refreshingRef = useRef(false);
  useEffect(() => {
    refreshingRef.current = refreshing;
  }, [refreshing]);

  useEffect(() => {
    if (!enabled) return;
    const scroller = document.getElementById("app-scroll");
    if (!scroller) return;

    let startY: number | null = null;
    let startX = 0;
    let distance = 0;

    const onTouchStart = (event: TouchEvent) => {
      distance = 0;
      if (
        refreshingRef.current ||
        event.touches.length !== 1 ||
        scroller.scrollTop > 0
      ) {
        startY = null;
        return;
      }
      const target = event.target as Element | null;
      // A pull inside an open sheet/dialog or a form field belongs to
      // that surface, never to the list behind it.
      if (
        target?.closest(
          '[role="dialog"], input, textarea, select, [data-no-pull-refresh]',
        )
      ) {
        startY = null;
        return;
      }
      startY = event.touches[0].clientY;
      startX = event.touches[0].clientX;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (startY === null || event.touches.length !== 1) return;
      if (scroller.scrollTop > 0) {
        startY = null;
        distance = 0;
        setPull(0);
        return;
      }
      const deltaY = event.touches[0].clientY - startY;
      const deltaX = event.touches[0].clientX - startX;
      // Horizontal intent (or scrolling up) is not a pull.
      if (deltaY <= 0 || Math.abs(deltaX) > deltaY) {
        if (distance !== 0) {
          distance = 0;
          setPull(0);
        }
        return;
      }
      distance = pullDistance(deltaY);
      setPull(distance);
      // Claim the gesture once it is clearly a pull so the scroller
      // does not rubber-band or hand it to the browser.
      if (deltaY > 8 && event.cancelable) event.preventDefault();
    };

    const onTouchEnd = () => {
      const armed = pullArmed(distance);
      startY = null;
      distance = 0;
      setPull(0);
      if (armed && !refreshingRef.current) void refresh();
    };

    const onTouchCancel = () => {
      startY = null;
      distance = 0;
      setPull(0);
    };

    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", onTouchEnd, { passive: true });
    scroller.addEventListener("touchcancel", onTouchCancel, {
      passive: true,
    });
    return () => {
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", onTouchEnd);
      scroller.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [enabled, refresh]);

  useEffect(
    () => () => {
      if (failTimerRef.current !== null) {
        window.clearTimeout(failTimerRef.current);
      }
    },
    [],
  );

  return {
    /** A manual/pull refresh is showing its feedback. */
    refreshing,
    /** Current visible pull distance in px (0 when not pulling). */
    pull,
    /** When this list last fetched successfully, or null if never. */
    lastSuccessAt,
    /** The last manual refresh failed; content is the last good data. */
    manualFailed,
    refresh,
    refreshSilently,
    refreshInitial,
    resetFreshness,
  };
}

/**
 * The visible pull indicator, rendered at the top of the list. It
 * grows with the pull, spins while refreshing, and honestly reports a
 * failed manual refresh instead of pretending the data is fresh.
 */
export function PullRefreshIndicator({
  pull,
  refreshing,
  manualFailed,
  hasSuccess,
}: {
  pull: number;
  refreshing: boolean;
  manualFailed: boolean;
  hasSuccess: boolean;
}) {
  const armed = pullArmed(pull);
  const height = refreshing || manualFailed ? 52 : pull;
  if (height <= 0) return null;
  return (
    <div
      className="flex items-center justify-center overflow-hidden"
      style={{
        height,
        transition: pull > 0 ? undefined : "height 200ms ease",
      }}
    >
      {manualFailed && !refreshing ? (
        <p
          role="status"
          className="px-4 text-center text-[13px] font-bold text-[var(--fs-danger)]"
        >
          {hasSuccess
            ? "معرفناش نحدّث دلوقتي — اللي شايفه هو آخر تحديث ناجح"
            : "معرفناش نحدّث دلوقتي — جرّب تاني"}
        </p>
      ) : (
        <p
          role={refreshing ? "status" : undefined}
          aria-hidden={refreshing ? undefined : true}
          className="flex items-center gap-2 text-[13px] font-bold text-[var(--fs-text-muted)]"
        >
          <RefreshCw
            className={`h-4 w-4 text-[var(--fs-brand-text)] ${
              refreshing ? "animate-spin motion-reduce:animate-none" : ""
            }`}
            style={
              refreshing
                ? undefined
                : {
                    transform: `rotate(${Math.min(180, (pull / PULL_THRESHOLD_PX) * 180)}deg)`,
                  }
            }
            strokeWidth={2.4}
            aria-hidden="true"
          />
          {refreshing
            ? "بنحدّث…"
            : armed
              ? "سيب عشان نحدّث"
              : "اسحب لتحت للتحديث"}
        </p>
      )}
    </div>
  );
}

/**
 * Compact freshness label + manual refresh button (the non-touch /
 * keyboard fallback for the pull gesture).
 */
export function RefreshBar({
  lastSuccessAt,
  refreshing,
  onRefresh,
  disabled = false,
  refreshLabel = "حدّث القائمة",
}: {
  lastSuccessAt: number | null;
  refreshing: boolean;
  onRefresh: () => void;
  disabled?: boolean;
  refreshLabel?: string;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (lastSuccessAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [lastSuccessAt]);

  const label = freshnessLabel(lastSuccessAt, now);
  return (
    <div className="flex items-center justify-between gap-3">
      <p className="text-[12.5px] font-bold text-[var(--fs-text-muted)] tabular-nums">
        {label ?? "لسه ما اتحدّثتش"}
      </p>
      <button
        type="button"
        onClick={onRefresh}
        disabled={disabled || refreshing}
        aria-busy={refreshing || undefined}
        aria-label={refreshing ? "بنحدّث…" : refreshLabel}
        className="tap inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full border border-[var(--fs-border)] bg-[var(--fs-surface)] px-3.5 text-[13px] font-bold text-[var(--fs-text)] transition active:scale-[0.98] disabled:opacity-50"
      >
        <RefreshCw
          className={`h-4 w-4 ${refreshing ? "animate-spin motion-reduce:animate-none" : ""}`}
          strokeWidth={2.4}
          aria-hidden="true"
        />
        حدّث
      </button>
    </div>
  );
}
