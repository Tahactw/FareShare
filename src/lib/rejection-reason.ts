/**
 * Admin rejection-reason normalization (#943), extracted unchanged
 * from the old browser-prompt flow in AdminDriverSubscriptions:
 * trim, cap at 500 code points (the DB limit; never split a
 * surrogate pair), and fall back to the default reason when the
 * admin leaves it empty.
 */
import { stripInvisibleControlsMultiline } from "./invisible-controls.ts";

export const DEFAULT_REJECTION_REASON =
  "إثبات الدفع مش واضح. ارفع صورة أوضح.";

export function normalizeRejectionReason(raw: string): string {
  return (
    [...stripInvisibleControlsMultiline(raw).trim()].slice(0, 500).join("") ||
    DEFAULT_REJECTION_REASON
  );
}
