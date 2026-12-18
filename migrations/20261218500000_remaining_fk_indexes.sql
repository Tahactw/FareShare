-- Remaining live FK lookup indexes (pr-watch 2026-12-18 22:55,
-- fresh audit hunt, no open PRs; Gemini skipped per Taha STOP
-- SIGN-IN 22:02, NO copy/design change; Issues untouched).
--
-- Live catalog probe (2026-12-18): after 20261218490000, these
-- single-column FKs still have no index with the FK column first,
-- so every parent delete / lookup seq-scans the child table:
--   boarding_pin_attempts.trip_id      (trip delete CASCADE)
--   campus_meetup_points.campus_id     (client eq campus_id +
--                                       is_active on commute/new,
--                                       matches; campus CASCADE)
--   commute_intents.campus_id          (campus delete check)
--   safety_reports.reviewed_by         (profile delete check)
--   settlements.disputed_by            (profile delete check)
--   trip_participants.intent_id        (intent delete check)
--   trip_ratings.rater_id              (profile delete check)
--   trip_share_links.created_by        (exit-revoke trigger
--                                       20261218220000 updates by
--                                       created_by + trip_id;
--                                       profile delete CASCADE)
--   trips.meetup_point_id              (meetup point delete check)
--   trips.vehicle_id                   (vehicle delete check)
--   user_profiles.campus_id            (campus delete check)
--   verification_submissions.reviewed_by (profile delete check)
-- Retired departure_rooms FKs deliberately excluded (revoked,
-- empty, #10 closed by Taha). Plain CREATE INDEX IF NOT EXISTS,
-- partial where the column is nullable. No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE INDEX IF NOT EXISTS idx_boarding_pin_attempts_trip
  ON public.boarding_pin_attempts (trip_id);

CREATE INDEX IF NOT EXISTS idx_campus_meetup_points_campus
  ON public.campus_meetup_points (campus_id)
  WHERE is_active;

CREATE INDEX IF NOT EXISTS idx_commute_intents_campus
  ON public.commute_intents (campus_id);

CREATE INDEX IF NOT EXISTS idx_safety_reports_reviewed_by
  ON public.safety_reports (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_settlements_disputed_by
  ON public.settlements (disputed_by)
  WHERE disputed_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trip_participants_intent
  ON public.trip_participants (intent_id)
  WHERE intent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trip_ratings_rater
  ON public.trip_ratings (rater_id);

CREATE INDEX IF NOT EXISTS idx_trip_share_links_creator
  ON public.trip_share_links (created_by, trip_id);

CREATE INDEX IF NOT EXISTS idx_trips_meetup_point
  ON public.trips (meetup_point_id);

CREATE INDEX IF NOT EXISTS idx_trips_vehicle
  ON public.trips (vehicle_id)
  WHERE vehicle_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_profiles_campus
  ON public.user_profiles (campus_id);

CREATE INDEX IF NOT EXISTS idx_verification_reviewed_by
  ON public.verification_submissions (reviewed_by)
  WHERE reviewed_by IS NOT NULL;
