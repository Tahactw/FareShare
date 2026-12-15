-- Driver-table caps + subscription proof-key validation (pr-watch audit,
-- 2026-12-15; Gemini 3.1 Pro Q1/Q2 TRUE, GO-WITH-EDITS).
--
-- Gap: driver_subscriptions and trip_live_positions were created after
-- the 2026-12-11 text/numeric cap migrations, so they escaped them.
-- Live audit: 0 rows in both tables, and no caps beyond status/lat/lng/
-- heading/state.
--
-- 1) proof_s3_key was completely unvalidated. verification_submissions
--    keys must live under the caller's own verifications/<uid>/ prefix
--    (guard_verification_insert), but a subscription "payment proof"
--    could be ANY string — including the driver's own student-ID /
--    license document key, or any known/leaked private key — and the
--    admin queue would open a signed URL for it believing it is an
--    InstaPay screenshot. The only legitimate writer
--    (DriverSubscriptionCard) uploads to
--    verifications/<uid>/subscription_proof-<ts>-<rand>.<ext>, so the
--    guard requires exactly that prefix under the ROW's user_id
--    (admin-opened cycles included: the proof, when present, was
--    uploaded by the driver under the driver's prefix).
--
--    Trigger order: BEFORE triggers fire alphabetically by name, so
--    driver_subscriptions_proof_key_guard runs AFTER
--    driver_subscriptions_guard_write, which has already pinned
--    NEW.user_id to the caller on non-admin inserts. Do not rename
--    either trigger without preserving that order. Validation runs
--    on insert and whenever the key changes; admin status flips /
--    cancel / refund writes that do not touch the key are never
--    blocked by it.
--
-- 2) Length caps matching the 2026-12-11 precedents: keys 512,
--    InstaPay/wallet strings 120, rejection reasons 500.
--
-- 3) trip_live_positions speed/accuracy upper bounds. speed 100 m/s
--    (360 km/h) is beyond any road trip; accuracy 1,000,000 m still
--    admits degraded cell/network fixes (Gemini edit) while rejecting
--    corrupt values. An upper bound also rejects NaN/+Infinity, which
--    the existing >= 0 checks let through (NaN compares greater than
--    everything in Postgres).

CREATE OR REPLACE FUNCTION public.guard_driver_subscription_proof_key()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;
  IF NEW.proof_s3_key IS NOT NULL
     AND (TG_OP = 'INSERT'
          OR NEW.proof_s3_key IS DISTINCT FROM OLD.proof_s3_key) THEN
    IF NEW.user_id IS NULL
       OR NEW.proof_s3_key = ''
       OR NOT starts_with(
            NEW.proof_s3_key,
            'verifications/' || NEW.user_id || '/subscription_proof-')
       OR position('..' IN NEW.proof_s3_key) > 0 THEN
      RAISE EXCEPTION 'invalid_subscription_proof_key'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_driver_subscription_proof_key()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS driver_subscriptions_proof_key_guard
  ON public.driver_subscriptions;
CREATE TRIGGER driver_subscriptions_proof_key_guard
  BEFORE INSERT OR UPDATE ON public.driver_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_driver_subscription_proof_key();

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_proof_key_len;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_proof_key_len
  CHECK (proof_s3_key IS NULL OR char_length(proof_s3_key) <= 512);

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_instapay_len;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_instapay_len
  CHECK (refund_instapay IS NULL OR char_length(refund_instapay) <= 120);

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_rejection_reason_len;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_rejection_reason_len
  CHECK (rejection_reason IS NULL OR char_length(rejection_reason) <= 500);

ALTER TABLE public.trip_live_positions
  DROP CONSTRAINT IF EXISTS chk_trip_live_positions_speed_max;
ALTER TABLE public.trip_live_positions
  ADD CONSTRAINT chk_trip_live_positions_speed_max
  CHECK (speed_mps IS NULL OR speed_mps <= 100);

ALTER TABLE public.trip_live_positions
  DROP CONSTRAINT IF EXISTS chk_trip_live_positions_accuracy_max;
ALTER TABLE public.trip_live_positions
  ADD CONSTRAINT chk_trip_live_positions_accuracy_max
  CHECK (accuracy_m IS NULL OR accuracy_m <= 1000000);
