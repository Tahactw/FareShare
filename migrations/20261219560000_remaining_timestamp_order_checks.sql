-- Remaining timestamp-order CHECKs
-- (pr-watch 2026-12-19 20:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- 20261219080000 pinned the main server-stamped event pairs
-- (subscription period, share-link window, safety/settlement/
-- participant/waitlist events after creation) and later rounds
-- added the subscription/push/profile/waitlist updated_at
-- forms, but three writer-ordered pairs still lived only in
-- the writers/guards:
--
-- 1. verification_submissions.reviewed_at: the admin queue
--    and review_vehicle_registration stamp reviewed_at = now()
--    on a decision, created_at is server-forced on insert and
--    pinned on update, and the status-coherence CHECK pairs
--    the stamp with the decision -- but nothing stops an
--    admin/service bypass write storing a review stamp from
--    before the document was submitted, corrupting the audit
--    record of when a student/driver document was decided.
-- 2. trips.updated_at: both stamps are NOT NULL and every
--    writer leaves updated_at at or after the server-stamped
--    creation time, yet trips was the one updated_at table
--    without the updated-after-created CHECK its siblings
--    (subscriptions, push, profiles, waitlist, settlements)
--    already carry.
-- 3. trip_participants boarded_at vs arrived_at: boarding
--    requires arrival first (PIN flow answers not_arrived),
--    boarded_at is server-stamped by the boarding RPC, and
--    reactivation clears both stamps together -- but the
--    participant guard pins status/boarded_at, not
--    arrived_at, so a direct update of an own row could move
--    arrived_at to after boarded_at (the stale-tab race the
--    meetup client already defends against), making the
--    meetup record claim the rider arrived after boarding.
--    Either stamp alone stays legitimate (arrival without
--    boarding; boarding rows whose arrival was never
--    recorded), so only the both-present order is pinned.
--    Settlements payer/payee stamps are deliberately NOT
--    ordered here: a payer re-mark legitimately refreshes
--    payer_marked_paid_at while payee_confirmed_at stays.
--
-- Live probe 2026-12-19: 5 verification rows (5 reviewed,
-- 0 reviewed before created), 3 trips (0 updated before
-- created), 0 participants with both stamps inverted.
--
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.verification_submissions
  DROP CONSTRAINT IF EXISTS chk_verif_subs_reviewed_after_created;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_reviewed_after_created
  CHECK (reviewed_at IS NULL OR reviewed_at >= created_at);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_updated_after_created;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_updated_after_created
  CHECK (updated_at >= created_at);

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_boarded_after_arrived;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_boarded_after_arrived
  CHECK (
    arrived_at IS NULL
    OR boarded_at IS NULL
    OR boarded_at >= arrived_at
  );
