-- Subscription proof-key uniqueness (Agent 4 task 2/3, Dash 2026-12-17:
-- server-side subscription protection).
--
-- Audit result: the subscription write guard already pins amount (200),
-- coverage month, status transitions, activation window and refund math
-- server-side; proof keys must live under the driver's own
-- verifications/<uid>/subscription_proof- prefix; referenced proof
-- objects cannot be overwritten or deleted in storage; and both the
-- direct driver_carpool insert (guard_trip_write) and the room RPCs
-- (post_driver_offer / convert_room_to_trip) require
-- has_active_driver_subscription (active, starts_at <= now(),
-- expires_at > now()).
--
-- Remaining gap: one proof object could be referenced by more than one
-- subscription row. The legitimate client always uploads a fresh
-- timestamped key per submission, and a rejected row already refuses
-- resubmitting the same key (the update guard requires a distinct
-- key) -- but a NEW cycle (next month's renewal insert, or an
-- awaiting_payment row updated with an old key) could point at the
-- exact proof object that already paid for a previous month. The
-- admin queue would show the same InstaPay screenshot again, with
-- nothing server-side flagging that this evidence was already spent.
--
-- Fix: make the proof-key index unique. The partial index added by
-- 20261217070000 for the storage-policy EXISTS lookup is replaced by
-- a unique index on the same column/predicate, so that lookup stays
-- indexed and a second row referencing an already-spent proof key
-- fails with a unique violation instead of reaching the admin queue.
-- Race-proof under concurrent inserts, unlike a trigger check.
--
-- Note for whoever applies this: if production already contains two
-- rows sharing a proof_s3_key, index creation fails loudly -- those
-- rows are exactly the reuse this closes and need an admin look
-- before re-running. Legitimate flows never share a key, so no
-- client change is needed.

DROP INDEX IF EXISTS public.idx_driver_subscriptions_proof_s3_key;
CREATE UNIQUE INDEX idx_driver_subscriptions_proof_s3_key
  ON public.driver_subscriptions (proof_s3_key)
  WHERE proof_s3_key IS NOT NULL;
