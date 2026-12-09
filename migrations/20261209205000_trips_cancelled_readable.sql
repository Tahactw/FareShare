-- Authenticated-QA fix #3 (2026-12-09): a trip could never be cancelled.
-- The trips SELECT policy only makes rows visible in statuses
-- ('matching','locked','boarding','in_progress','completed'). The data API
-- updates rows with RETURNING, so an UPDATE that sets status='cancelled'
-- produces a row the caller can no longer select — and the whole write is
-- refused. The UI already has a cancelled state («الرحلة اتلغت»), so make
-- cancelled trips readable too; matching/browsing queries filter by
-- status='matching' themselves.

DROP POLICY IF EXISTS "Verified students read active matching trips" ON public.trips;
CREATE POLICY "Verified students read active matching trips"
  ON public.trips FOR SELECT
  USING (
    public.current_user_is_verified()
    AND status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed', 'cancelled')
  );
