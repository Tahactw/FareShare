"use client";

/**
 * Centralized RTL toast/snackbar system (issue #815).
 *
 * One shared primitive for key-action confirmations and errors (join,
 * publish, board, settle cash, subscription proof). Field-level form
 * validation stays inline next to its field — never toast that.
 *
 * Policy:
 * - At most TOAST_MAX_VISIBLE toasts on screen; a newer toast replaces
 *   the oldest instead of stacking without bound.
 * - An identical kind+message re-toast refreshes the existing toast's
 *   timer instead of duplicating it (rapid double-taps stay clean).
 * - Auto-dismiss: success/info after 4.5s, errors after 7s (they carry
 *   the recovery instruction). Every toast also has a manual close.
 * - The live region is always mounted with aria-live="polite" so screen
 *   readers announce toasts inserted into it; errors use role="alert".
 * - Positioned fixed above the bottom nav (4rem + safe area) on mobile
 *   and above the safe area on md+ where the nav is hidden, so a toast
 *   never covers the nav. The container is pointer-events-none; only
 *   the toast itself takes taps, so it never blocks the page CTA.
 * - Entrance is a small rise/fade via motion-safe transitions only —
 *   under prefers-reduced-motion there is no slide animation at all.
 * - Mounted once in the root layout, so a toast fired right before a
 *   client-side navigation (join/publish success) survives the route
 *   change and is still seen on the destination page.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";

export type ToastKind = "success" | "error" | "info";

export interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
  dismiss: (id: number) => void;
}

export const TOAST_MAX_VISIBLE = 3;
const TOAST_DURATION_MS: Record<ToastKind, number> = {
  success: 4500,
  info: 4500,
  error: 7000,
};

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

const ToastContext = createContext<ToastApi | null>(null);

const KIND_STYLE: Record<
  ToastKind,
  { icon: typeof CheckCircle2; accent: string; border: string }
> = {
  success: {
    icon: CheckCircle2,
    accent: "var(--fs-success)",
    border: "var(--fs-success-border)",
  },
  error: {
    icon: AlertCircle,
    accent: "var(--fs-danger)",
    border: "color-mix(in srgb, var(--fs-danger) 45%, transparent)",
  },
  info: {
    icon: Info,
    accent: "var(--fs-info)",
    border: "color-mix(in srgb, var(--fs-info) 45%, transparent)",
  },
};

function ToastCard({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: (id: number) => void;
}) {
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const { icon: Icon, accent, border } = KIND_STYLE[toast.kind];
  return (
    <div
      role={toast.kind === "error" ? "alert" : "status"}
      className={`pointer-events-auto flex items-start gap-2.5 rounded-2xl border bg-[var(--fs-surface)] px-4 py-3 text-sm font-semibold leading-6 text-[var(--fs-text)] shadow-[var(--fs-shadow-elevated)] motion-safe:transition motion-safe:duration-200 motion-safe:ease-out ${
        entered
          ? "opacity-100 motion-safe:translate-y-0"
          : "opacity-0 motion-safe:translate-y-2"
      }`}
      style={{ borderColor: border }}
    >
      <Icon
        className="mt-0.5 h-5 w-5 shrink-0"
        style={{ color: accent }}
        aria-hidden="true"
      />
      <p className="min-w-0 flex-1">{toast.message}</p>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="إغلاق التنبيه"
        className="tap -me-1.5 -mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--fs-muted)]"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  // Mirror of `toasts` so push/dismiss can compute the next stack (and
  // its timers) outside a state updater — updaters must stay pure.
  const toastsRef = useRef<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef(new Map<number, number>());

  const commit = useCallback((next: ToastItem[]) => {
    toastsRef.current = next;
    setToasts(next);
  }, []);

  const clearTimer = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      clearTimer(id);
      commit(toastsRef.current.filter((toast) => toast.id !== id));
    },
    [clearTimer, commit],
  );

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const text = message.trim();
      if (!text) return;
      const current = toastsRef.current;
      const existing = current.find(
        (toast) => toast.kind === kind && toast.message === text,
      );
      // Dedupe: same kind+message refreshes in place (timer reset
      // below) instead of stacking a second copy.
      const id = existing ? existing.id : nextIdRef.current++;
      clearTimer(id);
      timersRef.current.set(
        id,
        window.setTimeout(() => dismiss(id), TOAST_DURATION_MS[kind]),
      );
      if (existing) return;
      const next = [...current, { id, kind, message: text }];
      // Replace policy: cap the stack, oldest leaves first.
      while (next.length > TOAST_MAX_VISIBLE) {
        const dropped = next.shift();
        if (dropped) clearTimer(dropped.id);
      }
      commit(next);
    },
    [clearTimer, commit, dismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message) => push("success", message),
      error: (message) => push("error", message),
      info: (message) => push("info", message),
      dismiss,
    }),
    [push, dismiss],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {/* Always-mounted polite live region; fixed above the bottom nav
          (4rem + safe area) on mobile, safe-area only on md+. */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom)+12px)] z-[80] flex justify-center px-4 md:bottom-[calc(env(safe-area-inset-bottom)+16px)]"
      >
        <div className="flex w-full max-w-[430px] flex-col gap-2 md:max-w-md">
          {toasts.map((toast) => (
            <ToastCard key={toast.id} toast={toast} onDismiss={dismiss} />
          ))}
        </div>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return api;
}
