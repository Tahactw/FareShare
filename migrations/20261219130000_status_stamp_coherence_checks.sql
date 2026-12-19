-- Status/stamp coherence CHECKs (pr-watch 2026-12-19 05:25,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Three lifecycle statuses are defined by their stamps, but the
-- pairing lives only in the writers:
--   * trip_participants: every cancel path (leave, removal,
--     switch, waitlist promotion, reserve-cancel) sets
--     status='cancelled' WITH cancelled_at=now(), and every
--     reactivate path clears cancelled_at with the status. The
--     table would still accept a cancelled row with no stamp
--     (roster/history ordering loses when they left) or an
--     active row carrying a stale cancelled_at.
--   * trip_waitlist: promotion sets status='offered' WITH
--     offer_expires_at=now()+90s; accept/expire/cancel all clear
--     the expiry with the status. An offered row without an
--     expiry never lapses (seat held forever, expiry sweeps key
--     on offer_expires_at); a waiting row with a stale expiry
--     misreads as a live offer.
--   * settlements: pending means no cash claimed or confirmed
--     (insert guard pins payee_confirmed_at NULL, clients insert
--     pending with both stamps NULL), payer_sent means the payer
--     stamped payer_marked_paid_at and the payee has not
--     confirmed, settled means payee_confirmed_at is stamped
--     (guard + confirm client). disputed/waived deliberately
--     unconstrained: both are reachable from pending (no stamps)
--     and from payer_sent (paid stamp only).
-- A guard replacement or the admin/service bypass in the guards
-- could store any of these incoherent shapes today; the 04:55
-- trip-mode CHECK closed the same class for trips.
--
-- Fix: three CHECKs at exactly the writer forms. Existing rows
-- validate (live probe 2026-12-19: 0 participant cancel/stamp
-- mismatches, 0 waitlist offer/expiry mismatches, 0 settlement
-- stamp mismatches).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_cancelled_stamp;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_cancelled_stamp
  CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL));

ALTER TABLE public.trip_waitlist
  DROP CONSTRAINT IF EXISTS chk_waitlist_offer_expiry;
ALTER TABLE public.trip_waitlist
  ADD CONSTRAINT chk_waitlist_offer_expiry
  CHECK ((status = 'offered') = (offer_expires_at IS NOT NULL));

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_status_stamps;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_status_stamps
  CHECK (
    (status <> 'pending'
      OR (payer_marked_paid_at IS NULL
        AND payee_confirmed_at IS NULL))
    AND (status <> 'payer_sent'
      OR (payer_marked_paid_at IS NOT NULL
        AND payee_confirmed_at IS NULL))
    AND (status <> 'settled'
      OR payee_confirmed_at IS NOT NULL)
  );
