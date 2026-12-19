-- Live-position creator coherence composite FK
-- (pr-watch 2026-12-19 18:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a live-tracking position
-- is only meaningful from the trip's own driver -- Taha's
-- rule is Uber-style tracking for driver trips only, started
-- and stopped by the driver, and the insert/update RLS
-- (20261215160000, window-guarded 20261216213000) requires
-- user_id = caller AND trips.creator_id = caller AND
-- trip_mode = 'driver_carpool'. The client
-- (TripLiveTracking) only ever upserts its own creator row.
-- But the table FKs were single-column (trip_id -> trips.id,
-- user_id -> user_profiles), so a direct/bypass write or
-- policy replacement could store a position row on any trip
-- impersonating any student as its driver, and members (and
-- the family share link, which reads this row) would be
-- shown a fake live location for the trip. Live probe:
-- 0 positions, 0 incoherent, 3 trips.
--
-- Fix: composite FK (trip_id, user_id) ->
-- trips(id, creator_id) ON DELETE CASCADE, reusing the
-- UNIQUE (id, creator_id) added by 20261219480000. The
-- driver-mode/status/window gates stay in RLS; this pins
-- identity pairing. Coordinator applies to Supabase;
-- merging alone changes nothing.

ALTER TABLE public.trip_live_positions
  DROP CONSTRAINT IF EXISTS trip_live_positions_creator_coherence_fkey;
ALTER TABLE public.trip_live_positions
  ADD CONSTRAINT trip_live_positions_creator_coherence_fkey
  FOREIGN KEY (trip_id, user_id)
  REFERENCES public.trips(id, creator_id)
  ON DELETE CASCADE;
