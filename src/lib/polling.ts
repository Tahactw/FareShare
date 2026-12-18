// Shared polling scheduler (issue #939).
//
// One scheduler for every periodic refresh in the app, replacing fixed
// setInterval pollers that kept firing at full rate while offline, while
// the tab was hidden, or while the server kept failing — and that could
// stack overlapping requests on a slow network.
//
// Behaviour:
// - Healthy: the task runs every `intervalMs` (the caller's current
//   cadence is preserved exactly, no jitter on the success path).
// - Failure (task returns `false` or throws): the next delay doubles
//   per consecutive failure, capped at `maxIntervalMs`, with ±20%
//   jitter so many clients recovering at once do not retry in lockstep
//   (thundering herd). A success resets the failure count.
// - Offline or hidden: no requests at all. `resume()` (wired to the
//   `online` / visibility-return events by usePolling) runs the task
//   once, immediately.
// - In-flight dedupe: a second run never starts while one is in
//   flight. A resume/trigger during a run queues exactly one
//   follow-up run when the current one finishes.
// - `canRun` gate (e.g. an admin action owns the page): a gated tick
//   is skipped without counting as a failure and retried next interval.
//
// The core is framework-free and takes injectable timers/environment
// so it is unit-testable with fake timers (tests/polling.test.mjs).
// React wiring lives in usePolling.ts.

export type PollTask = () => Promise<boolean | void> | boolean | void;

export interface PollerOptions {
  /** Periodic interval, or null for resume/trigger-only (no timer). */
  intervalMs: number | null;
  /** Cap for the failure backoff. Default: max(60s, 8 × interval). */
  maxIntervalMs?: number;
  /** Run once immediately on start instead of after one interval. */
  immediate?: boolean;
  /** Extra gate checked before every run; false skips (not a failure). */
  canRun?: () => boolean;
  // Injectable environment for tests; defaults read the browser.
  isOnline?: () => boolean;
  isVisible?: () => boolean;
  random?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
}

export interface Poller {
  start: () => void;
  stop: () => void;
  /** Pause scheduling (offline / hidden). An in-flight run finishes. */
  pause: () => void;
  /** Run once now (online / visibility return), resetting backoff. */
  resume: () => void;
  /** Manual refresh now; queues one follow-up if a run is in flight. */
  trigger: () => void;
}

/**
 * Delay before the next run after `failures` consecutive failures.
 * failures = 0 is the healthy cadence: exactly `intervalMs`.
 * Otherwise interval × 2^failures, capped, with ±20% jitter.
 */
export function nextPollDelay(
  intervalMs: number,
  failures: number,
  maxIntervalMs: number,
  random: () => number = Math.random,
): number {
  if (failures <= 0) return intervalMs;
  const capped = Math.min(maxIntervalMs, intervalMs * 2 ** failures);
  const jitterFactor = 0.8 + random() * 0.4; // 0.8 … 1.2
  return Math.round(capped * jitterFactor);
}

export function createPoller(task: PollTask, options: PollerOptions): Poller {
  const intervalMs = options.intervalMs;
  const maxIntervalMs =
    options.maxIntervalMs ?? Math.max(60_000, (intervalMs ?? 0) * 8);
  const isOnline =
    options.isOnline ??
    (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const isVisible =
    options.isVisible ??
    (() =>
      typeof document === "undefined" ||
      document.visibilityState === "visible");
  const random = options.random ?? Math.random;
  const setTimeoutFn =
    options.setTimeoutFn ??
    ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimeoutFn =
    options.clearTimeoutFn ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));

  let running = false; // start()ed and not stop()ed
  let paused = false;
  let inFlight = false;
  let queued = false; // one follow-up requested during a run
  let pausedDuringRun = false; // pause() landed while a run was in flight
  let failures = 0;
  let timer: unknown = null;
  let generation = 0; // bumped on stop so stale completions do nothing

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeoutFn(timer);
      timer = null;
    }
  };

  const schedule = (delayMs: number | null) => {
    clearTimer();
    if (!running || paused || delayMs === null) return;
    timer = setTimeoutFn(() => {
      timer = null;
      void run();
    }, delayMs);
  };

  const run = async (): Promise<void> => {
    if (!running || paused || inFlight) return;
    if (!isOnline() || !isVisible()) {
      // Offline/hidden: stay silent until resume() is called by the
      // online/visibility listeners. No timer, zero requests.
      paused = true;
      return;
    }
    if (options.canRun && !options.canRun()) {
      schedule(intervalMs);
      return;
    }
    inFlight = true;
    pausedDuringRun = false;
    const gen = generation;
    let ok = true;
    try {
      ok = (await task()) !== false;
    } catch {
      ok = false;
    }
    inFlight = false;
    if (!running || gen !== generation) return;
    failures = ok ? 0 : failures + 1;
    if (queued) {
      queued = false;
      // A resume/trigger arrived mid-run: one immediate follow-up,
      // unless we were paused (offline/hidden) in the meantime.
      if (!paused) {
        void run();
        return;
      }
    }
    if (paused) return;
    // If we went offline/hidden during the run, the pause listener
    // already fired; the isOnline/isVisible check in run() also
    // guards the next scheduled tick.
    schedule(
      intervalMs === null
        ? null
        : nextPollDelay(intervalMs, failures, maxIntervalMs, random),
    );
  };

  const runNow = (queueIfBusy: boolean) => {
    if (!running) return;
    paused = false;
    failures = 0;
    clearTimer();
    if (inFlight) {
      // A resume burst (focus + visibilitychange together) must not
      // queue a duplicate: the in-flight run is already fresh. Only
      // queue when the run started before a pause (e.g. pre-hide
      // fetch, tab returns) or on an explicit manual trigger.
      if (queueIfBusy || pausedDuringRun) queued = true;
      return;
    }
    void run();
  };

  return {
    start() {
      if (running) return;
      running = true;
      paused = false;
      failures = 0;
      if (options.immediate) {
        void run();
      } else {
        schedule(intervalMs);
      }
    },
    stop() {
      running = false;
      queued = false;
      generation += 1;
      clearTimer();
    },
    pause() {
      paused = true;
      queued = false;
      if (inFlight) pausedDuringRun = true;
      clearTimer();
    },
    resume: () => runNow(false),
    trigger: () => runNow(true),
  };
}
