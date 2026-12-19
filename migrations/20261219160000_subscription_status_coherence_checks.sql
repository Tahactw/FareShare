-- Subscription status coherence (pr-watch 2026-12-19 06:25,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix, no
-- other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Continuation of the status/stamp coherence series (05:25
-- participants/waitlist/settlements). A driver_subscriptions
-- row's status is defined by fields only
-- guard_driver_subscription_write maintains: activation
-- (admin, from awaiting/proof/rejected/expired) server-sets
-- starts_at/expires_at, and expiry only flips an active row
-- past its expires_at, so active/expired rows always carry
-- the paid period; proof_submitted is only entered with a
-- proof key (insert or driver resubmit) and submitted_at
-- stamped now(); cancel_requested is only entered through
-- the cancel paths, which stamp cancel_requested_at and
-- record the refund destination, amount and days remaining
-- (pro-rata for the active month, zero for a pending future
-- renewal), and cancelled is only the admin refund-sent
-- close of such a row, stamping refund_sent_at/cancelled_at.
-- The table itself only paired starts/expires and ordered
-- the stamps, so an admin/service write or a future guard
-- replacement could store a period-less active subscription
-- (publishability and renewal math read starts/expires), a
-- proof_submitted row with no proof for the admin to review,
-- or a cancel_requested row with no refund destination or
-- amount for the admin queue to pay.
--
-- Fix: three CHECKs at exactly the writer forms. Existing
-- rows validate (live probe 2026-12-19: 1 active row with
-- proof, submitted stamp and full period, 0 incoherent).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_status_period;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_status_period CHECK (
    status NOT IN ('active', 'expired')
    OR (starts_at IS NOT NULL AND expires_at IS NOT NULL)
  );

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_proof_submitted_proof;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_proof_submitted_proof CHECK (
    status <> 'proof_submitted'
    OR (proof_s3_key IS NOT NULL AND submitted_at IS NOT NULL)
  );

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_cancel_refund_fields;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_cancel_refund_fields CHECK (
    (status <> 'cancel_requested'
      OR (cancel_requested_at IS NOT NULL
        AND refund_instapay IS NOT NULL
        AND refund_amount_egp IS NOT NULL
        AND refund_days_remaining IS NOT NULL))
    AND (status <> 'cancelled'
      OR (cancel_requested_at IS NOT NULL
        AND refund_instapay IS NOT NULL
        AND refund_amount_egp IS NOT NULL
        AND refund_days_remaining IS NOT NULL
        AND refund_sent_at IS NOT NULL
        AND cancelled_at IS NOT NULL))
  );
