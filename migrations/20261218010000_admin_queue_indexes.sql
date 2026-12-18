-- Admin queue indexes (issue #946).
--
-- The three admin queues page FIFO by (created_at, id) filtered by
-- status (and submission_type for verifications). Existing indexes:
--   driver_subscriptions (status, created_at)
--   verification_submissions (status, created_at)
--   safety_reports (reporter_id, created_at) only
-- None carries the id tiebreak the keyset cursor needs, and
-- safety_reports had no status index at all, so its queue query
-- could not use an index for filter+order. Add cursor-shaped
-- indexes; the older (status, created_at) indexes become redundant
-- prefixes but are left in place (dropping is a separate cleanup).
CREATE INDEX IF NOT EXISTS safety_reports_status_created_id_idx
  ON public.safety_reports (status, created_at, id);

CREATE INDEX IF NOT EXISTS verification_submissions_status_type_created_id_idx
  ON public.verification_submissions (status, submission_type, created_at, id);

CREATE INDEX IF NOT EXISTS driver_subscriptions_status_created_id_idx
  ON public.driver_subscriptions (status, created_at, id);
