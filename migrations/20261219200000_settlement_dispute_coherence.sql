-- Settlement dispute-metadata coherence (remy-work 2026-12-19
-- 07:29, fleet PR #1132 held unchanged b5d3a29 on the money-copy
-- fix, no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- A disputed settlement is only meaningful with its dispute
-- record, but that pairing lived only in the writers:
-- guard_settlement_insert stamps disputed_by / disputed_at /
-- dispute_from_status='pending' server-side on a direct disputed
-- insert and NULLs all four dispute fields for pending/payer_sent
-- (any other insert status is forced back to pending, fields
-- NULL); guard_settlement_update stamps the same triple with
-- dispute_from_status = the exact pre-dispute status on entering
-- disputed, preserves it while staying disputed, and clears all
-- four fields on leaving disputed (withdraw/settle/waive). The
-- reason is stored trimmed-or-NULL (nullif(btrim(...))) by both
-- guards. The one legacy shape the update guard explicitly
-- preserves is a pre-metadata disputed row with all four fields
-- NULL (withdraw derives the return status from
-- payer_marked_paid_at). dispute_from_status also mirrors the
-- paid stamp: 'pending' means payment was never marked,
-- 'payer_sent' means it was (the status/stamp CHECK already pins
-- that pairing for the non-disputed statuses).
--
-- The table itself only checked the dispute_from_status enum and
-- the reason length, so an admin/service write or a future guard
-- replacement could store a settled/waived row still carrying a
-- stale dispute record, a disputed row with a reviewer but no
-- stamp (or the reverse), a dispute attributed to a third party
-- who is neither payer nor payee, or a from_status that
-- contradicts the paid stamp and would withdraw to the wrong
-- status.
--
-- Fix: one CHECK at exactly the writer forms -- non-disputed
-- rows carry no dispute record; disputed rows carry either the
-- full server-stamped record (disputer is payer or payee, stamp
-- and from_status present, from_status matching the paid stamp)
-- or the all-NULL legacy record; the reason is NULL or trimmed
-- non-blank. Existing rows validate (live probe 2026-12-19:
-- 0 settlements).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_dispute_coherence;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_dispute_coherence CHECK (
    (
      (status <> 'disputed'
        AND dispute_reason IS NULL
        AND disputed_by IS NULL
        AND disputed_at IS NULL
        AND dispute_from_status IS NULL)
      OR
      (status = 'disputed'
        AND (
          (disputed_by IS NULL
            AND disputed_at IS NULL
            AND dispute_from_status IS NULL
            AND dispute_reason IS NULL)
          OR
          (disputed_by IN (payer_id, payee_id)
            AND disputed_at IS NOT NULL
            AND dispute_from_status IS NOT NULL
            AND ((dispute_from_status = 'pending'
                    AND payer_marked_paid_at IS NULL)
              OR (dispute_from_status = 'payer_sent'
                    AND payer_marked_paid_at IS NOT NULL)))
        ))
    )
    AND (dispute_reason IS NULL
      OR (length(btrim(dispute_reason)) > 0
        AND dispute_reason = btrim(dispute_reason)))
  );
