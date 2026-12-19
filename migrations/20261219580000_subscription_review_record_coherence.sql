-- Subscription review-record coherence CHECKs
-- (pr-watch 2026-12-19 20:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- A driver subscription's review record lived only in the
-- writers: guard_driver_subscription_write NULLs reviewed_by /
-- reviewed_at / rejection_reason on insert, stamps reviewer +
-- stamp together on activation, rejection and refund-send, and
-- NULLs the reason on activation and on driver resubmit; the
-- admin client always sends a trimmed non-blank reason on
-- rejection (normalizeRejectionReason defaults when empty), and
-- the driver card renders that reason as the explanation the
-- driver must act on. The table only length-capped the reason
-- (20261215190000) and 20261219160000 pinned status/period/proof/
-- refund fields, so an admin/service bypass write (the guard
-- returns NEW untouched there) or a future guard edit could
-- store a reviewer with no stamp, a rejected subscription with
-- no reason for the driver, or a stale rejection reason on an
-- awaiting/proof/active/expired row the cards would surface as
-- a current rejection.
--
-- Two deliberate exclusions: reviewed_at without reviewed_by
-- stays legal because the reviewed_by FK is ON DELETE SET NULL
-- (deleting a reviewer profile must not fail or erase the
-- stamp), and cancel_requested/cancelled may carry a reason --
-- the renewal-close path stamps its explanatory note there.
-- Live probe: 1 active row, 0 incoherent on every shape below.
--
-- Fix: pin the pairing at the table. Existing rows validate;
-- every legitimate writer already stores these shapes.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_reviewer_stamp;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_reviewer_stamp
  CHECK (reviewed_by IS NULL OR reviewed_at IS NOT NULL);

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_rejection_reason_coherence;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_rejection_reason_coherence
  CHECK (
    (rejection_reason IS NULL
      OR (length(btrim(rejection_reason)) > 0
        AND rejection_reason = btrim(rejection_reason)))
    AND (status <> 'rejected' OR rejection_reason IS NOT NULL)
    AND (status NOT IN
        ('awaiting_payment', 'proof_submitted', 'active', 'expired')
      OR rejection_reason IS NULL)
  );
