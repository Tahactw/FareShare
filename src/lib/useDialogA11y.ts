"use client";

import { useEffect, useRef } from "react";

/**
 * Modal-sheet accessibility (a11y audit 2026-12-11): the app's six
 * role="dialog" aria-modal sheets had no Escape handling, no initial
 * focus, no focus trap, no focus return, and the background stayed
 * tabbable. This hook adds all of it without changing any visuals:
 *
 *   const dialogRef = useDialogA11y<HTMLDivElement>(open, onClose);
 *   <div data-dialog-root className="fixed inset-0 …">
 *     <button tabIndex={-1} aria-label="اقفل" onClick={onClose} … />
 *     <div ref={dialogRef} role="dialog" aria-modal="true" …>…</div>
 *   </div>
 *
 * - Escape closes (capture phase, stops propagation).
 * - Focus moves into the sheet on open: [data-dialog-initial-focus]
 *   first, else the first tabbable, else the panel itself.
 * - Tab/Shift+Tab cycle inside the panel.
 * - Everything outside [data-dialog-root] becomes inert while open
 *   (pre-existing inert states are preserved and restored).
 * - Focus returns to the opener on close.
 * RTL needs no special casing: tab order is DOM order.
 */

const FOCUSABLE = [
  'a[href]',
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "summary",
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex^="-"])',
].join(",");

function getTabbables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.closest("[inert]") &&
      el.getAttribute("aria-hidden") !== "true" &&
      el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== "hidden",
  );
}

function inertOutside(dialog: HTMLElement): () => void {
  const overlayRoot = dialog.closest<HTMLElement>("[data-dialog-root]");
  // Without the marker we cannot tell backdrop from background; focus
  // management still applies, inert is skipped rather than risk
  // disabling the backdrop.
  if (!overlayRoot) return () => {};
  const undo: Array<() => void> = [];
  let branch: HTMLElement = overlayRoot;
  while (branch.parentElement) {
    const parent: HTMLElement = branch.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (
        sibling === branch ||
        !(sibling instanceof HTMLElement) ||
        sibling.hasAttribute("inert")
      ) {
        continue;
      }
      sibling.setAttribute("inert", "");
      undo.push(() => {
        if (sibling.isConnected) sibling.removeAttribute("inert");
      });
    }
    if (parent === document.body) break;
    branch = parent;
  }
  return () => {
    for (const restore of undo.reverse()) restore();
  };
}

export function useDialogA11y<T extends HTMLElement = HTMLDivElement>(
  open: boolean,
  onClose: () => void,
) {
  const dialogRef = useRef<T>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
    const restoreInert = inertOutside(dialog);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = getTabbables(dialog);
      const active = document.activeElement;
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const focusOutside =
        !(active instanceof Node) || !dialog.contains(active);
      if (event.shiftKey) {
        if (focusOutside || active === first || active === dialog) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (focusOutside || active === last || active === dialog) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", handleKeyDown, true);

    const focusFrame = requestAnimationFrame(() => {
      const target =
        dialog.querySelector<HTMLElement>("[data-dialog-initial-focus]") ??
        getTabbables(dialog)[0] ??
        dialog;
      target.focus({ preventScroll: true });
    });

    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown, true);
      restoreInert();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  return dialogRef;
}
