-- Boarding-PIN attempt/participant coherence composite FK
-- (pr-watch 2026-12-19 18:55, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a boarding-PIN attempt row
-- is only meaningful for a participant of that trip --
-- board_trip_with_pin_status (20261217120000) is the sole
-- writer (table revoked from anon/authenticated) and returns
-- 'not_arrived' unless the caller holds a trip_participants
-- row in arrived_meetup status before any attempt is recorded.
-- But the table FKs were single-column (trip_id -> trips,
-- user_id -> user_profiles, 20261212063500), so a direct/bypass
-- write or RPC replacement could pre-lock any student out of
-- boarding any trip -- attempts >= 5 with a future locked_until
-- stored before they even join or arrive -- or plant lockout
-- rows the boarding flow then honours as earned. Live probe:
-- 0 attempt rows, 4 participants, 3 trips, 0 incoherent.
--
-- Fix: composite FK (trip_id, user_id) ->
-- trip_participants(trip_id, user_id) ON DELETE CASCADE
-- (participant rows are never hard-deleted by writers;
-- cascade only fires with the trip/profile cascades, matching
-- the table's existing FKs). The arrived_meetup gate stays in
-- the RPC; this pins identity pairing. Coordinator applies to
-- Supabase; merging alone changes nothing.

ALTER TABLE public.boarding_pin_attempts
  DROP CONSTRAINT IF EXISTS boarding_pin_attempts_participant_fkey;
ALTER TABLE public.boarding_pin_attempts
  ADD CONSTRAINT boarding_pin_attempts_participant_fkey
  FOREIGN KEY (trip_id, user_id)
  REFERENCES public.trip_participants(trip_id, user_id)
  ON DELETE CASCADE;
