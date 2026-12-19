-- One active host + driver-seats coherence
-- (pr-watch 2026-12-19 13:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe:
-- 1. Exactly one group admin per trip is Taha's leave-only +
--    auto-admin succession rule: the creator row lands as
--    driver/split_host (trip_host_on_insert, publish flows,
--    guard_participant_insert role-vs-mode check), and
--    leave_trip cancels the departing host before promoting
--    exactly one successor to split_host (driver leaving
--    cancels the whole trip instead). But the table itself
--    only has UNIQUE (trip_id, user_id): a bypass write
--    (postgres/service_role, guard/RPC replacement) could
--    store a second simultaneously-active driver/split_host
--    row, so lobby admin rendering, succession and the
--    driver-only tracking/settlement paths would see two
--    hosts for one 4-slot group. Live probe 2026-12-19:
--    4 participants, 0 trips with >1 active host.
-- 2. The driver row is not a passenger seat: every writer
--    stamps seats_reserved = 1 for role='driver'
--    (guard_participant_insert pins it, trip_host_on_insert
--    and both publish flows insert 1), while split_host/rider
--    rows carry their real 1..3. The table only checks
--    seats_reserved BETWEEN 1 AND 3, so a bypass write could
--    store a 3-seat driver row and inflate seat sums
--    (sonar member seats, boarded-seats fare denominator).
--    Live probe: driver row seats=1, 0 violations.
--
-- Fix: partial unique index at exactly the writer form +
-- CHECK pinning the driver row to its only writer form.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_one_active_host
  ON public.trip_participants (trip_id)
  WHERE role IN ('driver', 'split_host')
    AND status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded');

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_driver_seats_one;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_driver_seats_one
  CHECK (role <> 'driver' OR seats_reserved = 1);
