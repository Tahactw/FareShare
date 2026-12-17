// Pure queue rules for the global toast system (issue #936).
// One toast is visible at a time; the rest wait in a bounded FIFO
// queue so two confirmations never stack over the primary action.

export type ToastKind = "success" | "error" | "info";

export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  actionLabel?: string;
}

export const TOAST_QUEUE_MAX = 3;
export const TOAST_DEFAULT_MS = 4200;

// Long explanatory confirmations need longer to read; cap so a toast
// never squats over the bottom action for too long.
export function toastDurationMs(message: string): number {
  return Math.min(9000, Math.max(TOAST_DEFAULT_MS, message.length * 55));
}

// Enqueue behind the visible toast. Identical consecutive messages are
// deduped (double-tap / retry must not queue the same confirmation
// twice), and the queue is capped — the oldest waiting item drops.
export function enqueueToast(
  queue: ToastItem[],
  item: ToastItem,
): ToastItem[] {
  if (queue.some((t) => t.kind === item.kind && t.message === item.message)) {
    return queue;
  }
  const next = [...queue, item];
  return next.length > TOAST_QUEUE_MAX
    ? next.slice(next.length - TOAST_QUEUE_MAX)
    : next;
}

// Dismiss the visible toast (queue[0]); the next one becomes visible.
export function dismissToast(queue: ToastItem[], id: number): ToastItem[] {
  return queue.filter((t) => t.id !== id);
}
