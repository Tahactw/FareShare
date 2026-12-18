"use client";

// React wiring for the shared polling scheduler (issue #939).
// See polling.ts for the scheduling behaviour (backoff + jitter,
// offline/hidden stop, in-flight dedupe). This hook only connects it
// to the component lifecycle and the browser events:
// - `offline` / tab hidden  -> pause (zero requests)
// - `online` / tab visible  -> one immediate resume run
// - window `focus`          -> one immediate run, if refreshOnFocus
//
// The task is read through a ref, so a new task identity (deps of the
// caller's useCallback changing) never restarts the poller or resets
// its backoff; the latest task is always the one that runs. Return
// `false` from the task (or throw) to signal a failed refresh and
// engage backoff; return `true`/nothing on success.

import { useCallback, useEffect, useRef } from "react";
import { createPoller, type PollTask } from "./polling";

export interface UsePollingOptions {
  /** Periodic interval, or null for resume/trigger-only (no timer). */
  intervalMs: number | null;
  maxIntervalMs?: number;
  /** Default true. When false the poller is stopped entirely. */
  enabled?: boolean;
  /** Run once on mount/enable instead of after one interval. */
  immediate?: boolean;
  /** Also refresh immediately on window focus. Default false. */
  refreshOnFocus?: boolean;
  /** Extra gate checked before every run; false skips (not a failure). */
  canRun?: () => boolean;
}

export function usePolling(
  task: PollTask,
  options: UsePollingOptions,
): { trigger: () => void } {
  const taskRef = useRef(task);
  const canRunRef = useRef(options.canRun);
  useEffect(() => {
    taskRef.current = task;
    canRunRef.current = options.canRun;
  });

  const pollerRef = useRef<ReturnType<typeof createPoller> | null>(null);
  const { intervalMs, maxIntervalMs, enabled = true, immediate, refreshOnFocus } =
    options;

  useEffect(() => {
    if (!enabled) return;
    const poller = createPoller(() => taskRef.current(), {
      intervalMs,
      maxIntervalMs,
      immediate,
      canRun: () => (canRunRef.current ? canRunRef.current() : true),
    });
    pollerRef.current = poller;

    const onOffline = () => poller.pause();
    const onOnline = () => poller.resume();
    const onVisibility = () => {
      if (document.visibilityState === "visible") poller.resume();
      else poller.pause();
    };
    const onFocus = () => poller.resume();

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisibility);
    if (refreshOnFocus) window.addEventListener("focus", onFocus);

    poller.start();
    return () => {
      poller.stop();
      if (pollerRef.current === poller) pollerRef.current = null;
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
      if (refreshOnFocus) window.removeEventListener("focus", onFocus);
    };
  }, [enabled, intervalMs, maxIntervalMs, immediate, refreshOnFocus]);

  const trigger = useCallback(() => {
    pollerRef.current?.trigger();
  }, []);

  return { trigger };
}
