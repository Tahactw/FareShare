-- Rating creator/participant coherence composite FKs
-- (remy-work 2026-12-19 17:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog 2026-12-19: a rating is only
-- meaningful as a boarded participant rating the trip
-- creator -- the summary client inserts ratee_id =
-- trip.creator_id and RLS (20261212073500) requires
-- ratee = trips.creator_id plus a boarded/completed
-- participant row for the rater. But the table FKs were
-- single-column (trip_id -> trips.id, rater/ratee ->
-- user_profiles), so a direct/bypass write or policy
-- replacement could store a rating of any student by any
-- non-participant on any trip, and the recompute trigger
-- would immediately fold it into that student's
-- rating_avg/rating_count trust surface. Live probe:
-- 0 ratings, 3 trips, 0 incoherent.
--
-- Fix: UNIQUE (id, creator_id) on trips, then composite
-- FKs on trip_ratings -- (trip_id, ratee_id) ->
-- trips(id, creator_id) replacing the single-column trip
-- FK with ON DELETE CASCADE preserved, and (trip_id,
-- rater_id) -> trip_participants(trip_id, user_id) ON
-- DELETE CASCADE (participant rows are never hard-deleted
-- by writers; cascade only fires with the trip/profile
-- cascades that already remove the rating). The boarded
-- status gate stays in RLS; this pins identity pairing.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS trips_id_creator_id_key;
ALTER TABLE public.trips
  ADD CONSTRAINT trips_id_creator_id_key
  UNIQUE (id, creator_id);

ALTER TABLE public.trip_ratings
  DROP CONSTRAINT IF EXISTS trip_ratings_trip_id_fkey;
ALTER TABLE public.trip_ratings
  ADD CONSTRAINT trip_ratings_creator_fkey
  FOREIGN KEY (trip_id, ratee_id)
  REFERENCES public.trips(id, creator_id)
  ON DELETE CASCADE;

ALTER TABLE public.trip_ratings
  DROP CONSTRAINT IF EXISTS trip_ratings_rater_participant_fkey;
ALTER TABLE public.trip_ratings
  ADD CONSTRAINT trip_ratings_rater_participant_fkey
  FOREIGN KEY (trip_id, rater_id)
  REFERENCES public.trip_participants(trip_id, user_id)
  ON DELETE CASCADE;
