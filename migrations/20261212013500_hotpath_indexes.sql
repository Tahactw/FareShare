-- 2026-12-12 hot-path indexes (remy-work): live pg_indexes audit showed
-- the FK/lookup columns behind the polling and own-history queries had
-- no supporting index, so each of these paths seq-scans its table as it
-- grows (tables are tiny pre-launch, so building them now is lock-free):
--   * home sonar (20s poll): trips status='matching' AND
--     departure_window_end >= now() ORDER BY departure_window_start
--     LIMIT 20 -- the existing window index leads with campus_id, which
--     the sonar never filters on, so it cannot serve the query. Keying
--     on departure_window_end first lets the planner range-seek past
--     stale 'matching' rows whose window already ended (nothing sweeps
--     them out of that status) instead of walking them in start order.
--   * trips by creator (home active-group + /trips/mine).
--   * trip_participants by user (home active-group, /trips/mine,
--     profile blocked-names) -- the unique index leads with trip_id.
--   * user_blocks by blocked_id -- the reverse half of
--     list_blocked_user_ids(), called on every home load; the PK leads
--     with blocker_id.
--   * settlements by payee (earnings, newest first).
--   * verification_submissions admin queue (status='pending', oldest
--     first) and own-submission lookups (user + type, newest first);
--     the one-pending partial unique index covers neither.
--   * departure_room_members by user (one-room RPC checks); the PK
--     leads with room_id.
--   * trip_ratings by ratee (recompute_profile_rating aggregates by
--     ratee_id on every rating insert).
-- commute_intents deliberately skipped: every client/RPC lookup filters
-- status='searching', which the partial unique index already serves.
CREATE INDEX IF NOT EXISTS idx_trips_matching_window
  ON public.trips (departure_window_end, departure_window_start)
  WHERE status = 'matching';

CREATE INDEX IF NOT EXISTS idx_trips_creator_created
  ON public.trips (creator_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_trip_participants_user_status
  ON public.trip_participants (user_id, status);

CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked
  ON public.user_blocks (blocked_id);

CREATE INDEX IF NOT EXISTS idx_settlements_payee_created
  ON public.settlements (payee_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_verification_status_created
  ON public.verification_submissions (status, created_at);

CREATE INDEX IF NOT EXISTS idx_verification_user_type_created
  ON public.verification_submissions (user_id, submission_type, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_departure_room_members_user
  ON public.departure_room_members (user_id);

CREATE INDEX IF NOT EXISTS idx_trip_ratings_ratee
  ON public.trip_ratings (ratee_id);
