"use client";

import { useId, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useDialogA11y } from "@/lib/useDialogA11y";

/**
 * In-brand confirmation bottom sheet (#943) replacing the browser's
 * raw browser confirm / prompt moments. Same language as the
 * existing sheets (InstallApp): bottom sheet on mobile, backdrop +
 * Escape close, focus trap and focus return via useDialogA11y,
 * reduced-motion respected, buttons >= 44px, theme via --fs-* vars.
 *
 * Cancel (button, backdrop, Escape) is always the zero-change path:
 * callers keep their decision logic in onConfirm only.
 */
export type ConfirmSheetSeverity = "normal" | "destructive";

export function ConfirmSheet({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "إلغاء",
  severity = "normal",
  initialFocus = "cancel",
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  severity?: ConfirmSheetSeverity;
  /** Where focus lands on open. "cancel" is the safe default for
   *  destructive moments; "children" for a sheet with an input. */
  initialFocus?: "cancel" | "confirm" | "children";
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  const titleId = useId();
  const descriptionId = useId();
  const dialogRef = useDialogA11y<HTMLDivElement>(open, onCancel);

  return (
    <AnimatePresence>
      {open ? (
        <div
          ref={dialogRef}
          data-dialog-root
          style={{ zIndex: 90 }}
          className="fixed inset-0"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descriptionId : undefined}
        >
          <motion.button
            type="button"
            tabIndex={-1}
            aria-label="اقفل"
            className="absolute inset-0 h-full w-full cursor-default bg-[var(--fs-scrim)]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.18 }}
            onClick={onCancel}
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: "spring", stiffness: 360, damping: 34 }
            }
            className="absolute inset-x-0 bottom-0 mx-auto w-full max-w-[430px] rounded-t-[28px] border-t border-[var(--fs-border)] bg-[var(--fs-surface)] px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl"
          >
            <div
              className="mx-auto mb-4 h-1 w-10 rounded-full bg-[var(--fs-border)]"
              aria-hidden="true"
            />
            <h2
              id={titleId}
              className="text-[18px] font-black leading-7 text-[var(--fs-text)]"
            >
              {title}
            </h2>
            {description ? (
              <p
                id={descriptionId}
                className="mt-1.5 text-sm leading-6 text-[var(--fs-text-muted)]"
              >
                {description}
              </p>
            ) : null}
            {children ? (
              <div
                className="mt-4"
                {...(initialFocus === "children"
                  ? { "data-dialog-initial-focus-wrap": "" }
                  : {})}
              >
                {children}
              </div>
            ) : null}
            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                {...(initialFocus === "confirm"
                  ? { "data-dialog-initial-focus": "" }
                  : {})}
                onClick={onConfirm}
                className={`tap flex min-h-[52px] w-full items-center justify-center rounded-2xl px-4 font-bold transition active:scale-[0.985] ${
                  severity === "destructive"
                    ? "bg-[var(--fs-danger)] text-[var(--fs-on-danger)]"
                    : "bg-[image:var(--fs-brand-grad)] text-[var(--fs-on-brand)] shadow-[var(--fs-shadow-btn)]"
                }`}
              >
                {confirmLabel}
              </button>
              <button
                type="button"
                {...(initialFocus === "cancel"
                  ? { "data-dialog-initial-focus": "" }
                  : {})}
                onClick={onCancel}
                className="tap flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-[var(--fs-surface-2)] px-4 font-bold text-[var(--fs-text)] transition active:scale-[0.985]"
              >
                {cancelLabel}
              </button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
