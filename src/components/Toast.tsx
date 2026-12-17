"use client";

// Global toast system (issue #936): one provider + useToast hook,
// mounted once in the root layout. One toast visible at a time above
// the BottomNav, FIFO queue behind it, aria-live polite without ever
// stealing focus, auto-dismiss, close button, optional single action.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { CheckCircle2, Info, X, XCircle } from "lucide-react";
import {
  dismissToast,
  enqueueToast,
  toastDurationMs,
} from "@/lib/toast-queue";
import type { ToastItem, ToastKind } from "@/lib/toast-queue";
import { useAuthIdentityInvalidation } from "@/lib/useAuthIdentityInvalidation";

export interface ToastOptions {
  actionLabel?: string;
  onAction?: () => void;
}

export interface ToastApi {
  success: (message: string, options?: ToastOptions) => void;
  error: (message: string, options?: ToastOptions) => void;
  info: (message: string, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error("useToast must be used inside <ToastProvider>");
  return api;
}

const KIND_ICON: Record<ToastKind, typeof CheckCircle2> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
};

const KIND_COLOR: Record<ToastKind, string> = {
  success: "text-[var(--fs-success-text,var(--fs-teal))]",
  error: "text-[var(--fs-danger)]",
  info: "text-[var(--fs-brand-text,var(--fs-brand))]",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<ToastItem[]>([]);
  const [leavingId, setLeavingId] = useState<number | null>(null);
  const idRef = useRef(0);
  const actionsRef = useRef(new Map<number, () => void>());
  const current = queue[0] ?? null;

  // A toast belongs to the account that triggered it: on sign-out /
  // account switch, drop visible + queued toasts (and their actions)
  // instead of showing the previous account's confirmation.
  useAuthIdentityInvalidation(() => {
    actionsRef.current.clear();
    setQueue([]);
    setLeavingId(null);
  });

  const show = useCallback(
    (kind: ToastKind, message: string, options?: ToastOptions) => {
      const text = message.trim();
      if (!text) return;
      idRef.current += 1;
      const id = idRef.current;
      if (options?.actionLabel && options.onAction) {
        actionsRef.current.set(id, options.onAction);
      }
      setQueue((q) =>
        enqueueToast(q, { id, kind, message: text, actionLabel: options?.actionLabel }),
      );
    },
    [],
  );

  const api: ToastApi = {
    success: (m, o) => show("success", m, o),
    error: (m, o) => show("error", m, o),
    info: (m, o) => show("info", m, o),
  };

  const dismissCurrent = useCallback(() => {
    setQueue((q) => {
      if (q[0]) actionsRef.current.delete(q[0].id);
      return q[0] ? dismissToast(q, q[0].id) : q;
    });
    setLeavingId(null);
  }, []);

  // Prune action callbacks for toasts dropped by dedupe/cap so the
  // ref map never leaks stale closures.
  useEffect(() => {
    const live = new Set(queue.map((t) => t.id));
    for (const id of actionsRef.current.keys()) {
      if (!live.has(id)) actionsRef.current.delete(id);
    }
  }, [queue]);

  // Auto-dismiss the visible toast; brief leave state for the exit
  // animation (skipped visually under prefers-reduced-motion).
  useEffect(() => {
    if (!current) return;
    const leaveTimer = setTimeout(
      () => setLeavingId(current.id),
      Math.max(0, toastDurationMs(current.message) - 220),
    );
    const dismissTimer = setTimeout(
      dismissCurrent,
      toastDurationMs(current.message),
    );
    return () => {
      clearTimeout(leaveTimer);
      clearTimeout(dismissTimer);
    };
  }, [current, dismissCurrent]);

  const Icon = current ? KIND_ICON[current.kind] : null;

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Persistent live region: screen readers hear each toast as it
          becomes visible; focus is never moved. */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-[80] mx-auto flex w-full max-w-[430px] justify-center px-4 md:bottom-6"
      >
        {current && Icon ? (
          <div
            key={current.id}
            className={`fs-toast pointer-events-auto flex w-full items-start gap-2.5 rounded-2xl border border-[var(--fs-border)] bg-[var(--fs-surface)] px-4 py-3 shadow-[var(--fs-shadow-elevated)] ${
              leavingId === current.id ? "fs-toast-leaving" : ""
            }`}
          >
            <Icon
              aria-hidden="true"
              className={`mt-0.5 h-5 w-5 shrink-0 ${KIND_COLOR[current.kind]}`}
            />
            <p className="min-w-0 flex-1 text-[14px] font-bold leading-relaxed text-[var(--fs-text)]">
              {current.message}
            </p>
            {current.actionLabel ? (
              <button
                type="button"
                className="tap shrink-0 rounded-lg px-2 py-1 text-[13px] font-black text-[var(--fs-brand-text,var(--fs-brand))]"
                onClick={() => {
                  actionsRef.current.get(current.id)?.();
                  dismissCurrent();
                }}
              >
                {current.actionLabel}
              </button>
            ) : null}
            <button
              type="button"
              aria-label="اقفل الرسالة"
              className="tap -m-1 shrink-0 rounded-lg p-1 text-[var(--fs-muted)]"
              onClick={dismissCurrent}
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}
