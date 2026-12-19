-- Subscription money / counter numeric CHECKs (pr-watch
-- 2026-12-19 02:25, fresh audit hunt, no open PRs; Gemini skipped
-- per Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design change;
-- Issues untouched).
--
-- Live catalog probe 2026-12-19: every numeric column in public
-- carries a range CHECK except driver_subscriptions.amount_egp,
-- refund_amount_egp, refund_days_remaining, refund_send_count and
-- boarding_pin_attempts.attempts (creation_rate_log.id is a
-- sequence PK). Those five are bounded only inside guard/RPC
-- bodies: guard_driver_subscription_write pins amount_egp := 200
-- on INSERT and := OLD.amount_egp on UPDATE (200 EGP/month is the
-- only revenue, no commission), computes refund_amount_egp as
-- round(200 * remaining / days_in_month, 2) with
-- refund_days_remaining clamped to the paid month (<= 31), zeroes
-- refund_send_count and only ever increments it; the boarding PIN
-- RPC inserts attempts = 1 and only increments/resets it. A guard
-- edit/bypass or a future direct writer could store a negative or
-- absurd money amount with nothing at the table level to stop it.
-- Live values validate: 1 subscription row amount 200.00, refund
-- fields NULL, refund_send_count 0; boarding_pin_attempts empty.
--
-- Fix: CHECKs at exactly the guard/RPC bounds, same DROP/ADD
-- pattern as 20261219040000. refund_send_count / attempts get the
-- non-negative floor only (no guard upper bound exists to mirror).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_amount_200;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_amount_200
  CHECK (amount_egp = 200);
ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_amount_range;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_amount_range
  CHECK (refund_amount_egp IS NULL
         OR (refund_amount_egp >= 0 AND refund_amount_egp <= 200));
ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_days_range;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_days_range
  CHECK (refund_days_remaining IS NULL
         OR (refund_days_remaining >= 0 AND refund_days_remaining <= 31));
ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_send_count_nonneg;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_send_count_nonneg
  CHECK (refund_send_count >= 0);
ALTER TABLE public.boarding_pin_attempts
  DROP CONSTRAINT IF EXISTS chk_boarding_pin_attempts_nonneg;
ALTER TABLE public.boarding_pin_attempts
  ADD CONSTRAINT chk_boarding_pin_attempts_nonneg
  CHECK (attempts >= 0);
