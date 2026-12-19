-- Refund proof/reference coherence checks
-- (pr-watch 2026-12-19 16:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: the refund-close record on
-- driver_subscriptions is defined only inside
-- guard_driver_subscription_write (latest definition
-- 20261218420000), which returns NEW untouched for
-- postgres/service_role:
--   * refund_reference is trimmed-or-NULL and must be 4..64
--     chars matching ^[A-Za-z0-9][A-Za-z0-9._/-]*$ (client
--     mirror normalizeRefundReference in src/lib/refund-proof.ts);
--     the table only caps its length at 64
--     (chk_driver_subs_refund_reference_len), so a bypass write
--     could store a 1-char, whitespace-padded or Arabic-Indic
--     reference the driver cannot copy into InstaPay.
--   * refund_reference / refund_proof_s3_key are stamped only
--     by the admin refund close, which also flips status to
--     'cancelled', stamps refund_sent_at and increments
--     refund_send_count; insert and both cancel-entry paths
--     null all of them and reset the count to 0, every other
--     path pins OLD.
--   * refund_received_at / refund_disputed_at are stamped only
--     by the driver confirm/dispute path on a cancelled row
--     with refund_sent_at set, exactly one of the two (the
--     other is cleared); a re-send clears both.
-- The table checks none of that pairing, so a bypass/service
-- write or guard replacement could store a refund reference on
-- an active subscription, a received+disputed pair, or a
-- send count with no send -- and refundProofState / the admin
-- queues read exactly those fields to decide whether money is
-- still owed.
--
-- Legacy shape kept legal: rows closed before the proof
-- columns existed (20261218150000) carry refund_sent_at with
-- refund_send_count = 0 and no reference/proof, so sent does
-- NOT imply count >= 1 here; only count > 0 implies a send.
-- Live probe 2026-12-19: 1 subscription (active, all refund
-- fields NULL, count 0), 0 incoherent under these forms.
--
-- Fix: two CHECKs at exactly the writer forms.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_reference_format;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_reference_format CHECK (
    refund_reference IS NULL
    OR (char_length(refund_reference) BETWEEN 4 AND 64
        AND refund_reference ~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$')
  );

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_proof_coherence;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_proof_coherence CHECK (
    (refund_sent_at IS NULL OR status = 'cancelled')
    AND (refund_send_count = 0
         OR (status = 'cancelled' AND refund_sent_at IS NOT NULL))
    AND ((refund_reference IS NULL
          AND refund_proof_s3_key IS NULL
          AND refund_received_at IS NULL
          AND refund_disputed_at IS NULL)
         OR (status = 'cancelled' AND refund_sent_at IS NOT NULL))
    AND NOT (refund_received_at IS NOT NULL
             AND refund_disputed_at IS NOT NULL)
  );
