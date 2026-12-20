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
// twice), and the queue is capped — the oldest WAITING item drops.
// queue[0] is on screen (Toast.tsx) with its auto-dismiss timer and
// optional action button, so a burst must never evict it mid-read:
// slicing the tail of a full queue did exactly that.
export function enqueueToast(
  queue: ToastItem[],
  item: ToastItem,
): ToastItem[] {
  if (queue.some((t) => t.kind === item.kind && t.message === item.message)) {
    return queue;
  }
  if (queue.length < TOAST_QUEUE_MAX) return [...queue, item];
  return [queue[0], ...queue.slice(2), item];
}

// Dismiss the visible toast (queue[0]); the next one becomes visible.
export function dismissToast(queue: ToastItem[], id: number): ToastItem[] {
  return queue.filter((t) => t.id !== id);
}
