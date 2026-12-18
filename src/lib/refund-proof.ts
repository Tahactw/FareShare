// Refund proof/reference rules (issue #935). The payment direction
// always had proof + review; the refund direction closed on a bare
// status flip, so a driver whose money never arrived had nothing to
// point at. These pure helpers are the client mirror of the DB guard
// in migrations/20261218150000_refund_proof_reference.sql — the guard
// is the authority, this only keeps the UI honest before the write.

export interface RefundProofFields {
  refund_amount_egp: number | null;
  refund_sent_at: string | null;
  refund_reference: string | null;
  refund_proof_s3_key: string | null;
  refund_received_at: string | null;
  refund_disputed_at: string | null;
}

/**
 * Normalize an InstaPay transaction reference as typed by admin.
 * References are opaque bank strings: keep letters/digits and the
 * separators banks print, reject anything that could be a phone
 * number pasted by mistake is NOT attempted — length + charset only.
 * Arabic-Indic digits normalize to Latin so the driver can copy the
 * reference into his banking app.
 */
export function normalizeRefundReference(value: string): string | null {
  const normalized = value
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .trim();
  if (normalized.length < 4 || normalized.length > 64) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(normalized)) return null;
  return normalized;
}

export type RefundProofState =
  | "not_sent"
  | "sent_with_proof"
  | "legacy_no_proof"
  | "received"
  | "disputed";

/**
 * Where a refund stands for the driver. Legacy rows closed before
 * proof existed stay honestly labelled — never invent a reference
 * for them, and the driver can still confirm or dispute receipt.
 */
export function refundProofState(row: RefundProofFields): RefundProofState {
  if (row.refund_received_at) return "received";
  if (row.refund_disputed_at) return "disputed";
  if (!row.refund_sent_at) return "not_sent";
  if (row.refund_reference || row.refund_proof_s3_key) {
    return "sent_with_proof";
  }
  return "legacy_no_proof";
}

/**
 * A refund with money owed may only close with a reference and/or an
 * uploaded transfer proof. A zero-amount close (nothing owed) needs
 * neither. Mirrors the DB guard's refund_proof_required raise.
 */
export function canCloseRefund(
  amountEgp: number | null,
  reference: string | null,
  proofKey: string | null,
): boolean {
  if (Number(amountEgp ?? 0) <= 0) return true;
  return Boolean(
    (reference && normalizeRefundReference(reference)) ||
      (proofKey && proofKey.trim().length > 0),
  );
}
