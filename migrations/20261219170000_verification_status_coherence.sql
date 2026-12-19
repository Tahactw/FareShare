-- Verification-submission status/review coherence (remy-work
-- 2026-12-19 06:29, fleet PR #1132 held unchanged b5d3a29 on the
-- money-copy fix, no other open PRs; Gemini skipped per Taha
-- STOP SIGN-IN 2026-12-18 22:02, NO copy/design change; Issues
-- untouched).
--
-- A verification decision is only meaningful with its review
-- record, but that pairing lived only in the writers:
-- guard_verification_insert forces pending with reviewed_by /
-- reviewed_at / rejection_reason NULL for non-admin inserts;
-- the admin queue update and review_vehicle_registration RPC
-- set reviewed_by + reviewed_at on both decisions and
-- rejection_reason (trimmed, non-empty, required) only on
-- rejection; guard_vehicle_write expires a still-pending
-- vehicle_registration, leaving the review fields NULL. The
-- table itself only checked the status enum and the reason
-- length, so an admin/service write or a future writer
-- replacement could store an approved student/driver document
-- with no reviewer on record, a rejection with no reason for
-- the user to act on, or a pending/expired row carrying a
-- stale review record.
--
-- Fix: one CHECK at exactly the writer forms -- pending and
-- expired carry no review record, approved carries reviewer +
-- stamp and no reason, rejected carries reviewer + stamp + a
-- non-blank reason. expires_at is deliberately excluded: no
-- writer sets it today, and a future document-expiry date on
-- an approved row would be legitimate. Existing rows validate
-- (live probe 2026-12-19: 5 rows, all approved with reviewer +
-- stamp and no reason, 0 incoherent).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.verification_submissions
  DROP CONSTRAINT IF EXISTS chk_verif_subs_status_coherence;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_status_coherence CHECK (
    (status IN ('pending', 'expired')
      AND reviewed_by IS NULL
      AND reviewed_at IS NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'approved'
      AND reviewed_by IS NOT NULL
      AND reviewed_at IS NOT NULL
      AND rejection_reason IS NULL)
    OR
    (status = 'rejected'
      AND reviewed_by IS NOT NULL
      AND reviewed_at IS NOT NULL
      AND rejection_reason IS NOT NULL
      AND length(btrim(rejection_reason)) > 0)
  );
