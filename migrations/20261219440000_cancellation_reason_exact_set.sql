-- Participant cancellation-reason exact-set + status pairing
-- (pr-watch 2026-12-19 15:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: trip_participants.
-- cancellation_reason is an enum-like text column whose table
-- constraint only caps its length at 500. Every live writer
-- stamps exactly one of five values, always on the flip to
-- status='cancelled':
--   * reserve_trip_seat trip-switch: 'switched_trip'
--   * remove_trip_participant: 'removed_by_creator'
--   * close_participants_on_trip_completed:
--     'arrived_not_boarded' / 'trip_completed'
--   * cancel_trip_internal p_reason: only literal any caller
--     or branch names is 'stale_trip_expired' (no live caller
--     in repo, pg_proc, or cron today)
-- Voluntary leave_trip cancels with the reason left NULL;
-- guard_participant_insert and reserve reactivation null it;
-- guard_participant_update pins it to OLD. Readers branch on
-- it: join_waitlist / offer_next_waitlisted refuse re-entry
-- when a cancelled row carries 'removed_by_creator'. A
-- bypass/service write or writer typo could therefore store
-- an unrecognised reason, or stamp a removal reason on a
-- still-active row, with nothing at the table stopping it.
-- Live probe: 4 participants, all confirmed, all reason NULL,
-- 0 incoherent under this form.
--
-- Fix: CHECK pinning reason to exactly the writer set, and
-- only on cancelled rows (NULL stays legal there for voluntary
-- leave). A new cancellation reason must extend this
-- constraint in its own migration -- that is the point.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_cancellation_reason_exact;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_cancellation_reason_exact
  CHECK (
    (status = 'cancelled'
      AND (cancellation_reason IS NULL
        OR cancellation_reason = ANY (ARRAY[
          'switched_trip',
          'removed_by_creator',
          'arrived_not_boarded',
          'trip_completed',
          'stale_trip_expired'
        ])))
    OR (status <> 'cancelled' AND cancellation_reason IS NULL)
  );
