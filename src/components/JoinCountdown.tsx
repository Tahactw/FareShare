"use client";

import { useEffect, useState } from "react";

import {
  joinCountdown,
  joinCountdownNextChangeMs,
} from "@/lib/join-countdown";

// Relative join-deadline chip (issue #824): «فاضل ٧ دقايق» next to the
// absolute clock time on the home and matches trip sheets.
//
// One shared scheduler for every mounted chip — never a per-card
// interval. It wakes only when a label can actually change (the next
// minute boundary of remaining time, or the deadline itself, so the
// chip reaches «قفلت» at window end), at least every 30s while a
// deadline is still open, and it pauses entirely while the tab is
// hidden, refreshing immediately when the tab comes back. The last
// chip to unmount clears the timer and the visibility listener.

type Subscriber = {
  windowEnd: string;
  notify: () => void;
};

const subscribers = new Set<Subscriber>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

function clearTimer() {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

function schedule() {
  clearTimer();
  if (subscribers.size === 0 || document.visibilityState === "hidden") {
    return;
  }
  const now = Date.now();
  let delay: number | null = null;
  for (const subscriber of subscribers) {
    const next = joinCountdownNextChangeMs(subscriber.windowEnd, now);
    if (next !== null && (delay === null || next < delay)) {
      delay = next;
    }
  }
  if (delay === null) return;
  timer = setTimeout(() => {
    timer = null;
    for (const subscriber of subscribers) subscriber.notify();
    schedule();
  }, Math.max(delay, 250));
}

function onVisibilityChange() {
  if (document.visibilityState === "hidden") {
    clearTimer();
    return;
  }
  // Back in view: refresh labels right away instead of waiting for
  // the next scheduled wake.
  for (const subscriber of subscribers) subscriber.notify();
  schedule();
}

function subscribe(subscriber: Subscriber): () => void {
  subscribers.add(subscriber);
  if (!listening) {
    document.addEventListener("visibilitychange", onVisibilityChange);
    listening = true;
  }
  schedule();
  return () => {
    subscribers.delete(subscriber);
    if (subscribers.size === 0) {
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      listening = false;
      return;
    }
    schedule();
  };
}

export default function JoinCountdown({
  windowEnd,
}: {
  windowEnd: string | null | undefined;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!windowEnd) return;
    return subscribe({
      windowEnd,
      notify: () => setNowMs(Date.now()),
    });
  }, [windowEnd]);

  if (!windowEnd) return null;
  const { state, label } = joinCountdown(windowEnd, nowMs);
  if (state === "invalid" || label === null) return null;

  const urgent = state === "urgent";
  const closed = state === "closed";
  return (
    <span
      // role="timer" carries an implicit aria-live="off": screen
      // readers can read the label on demand, but ticks never
      // announce themselves. The absolute clock time beside the
      // chip stays the stable, accurate reference.
      role="timer"
      aria-label={closed ? "الانضمام قفل" : `الانضمام ${label}`}
      className={`inline-flex min-w-[8.5rem] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 align-middle text-[12px] font-black tabular-nums ${
        closed
          ? "bg-[var(--fs-surface-alt)] text-[var(--fs-text-muted)]"
          : urgent
            ? "bg-[var(--fs-amber-bg)] text-[var(--fs-amber-text)]"
            : "bg-[var(--fs-surface-alt)] text-[var(--fs-text-muted)]"
      }`}
    >
      {urgent ? (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[var(--fs-amber-text)] motion-reduce:animate-none"
        />
      ) : null}
      <span aria-hidden="true">{label}</span>
    </span>
  );
}
