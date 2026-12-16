-- 2026-12-16 — Remy (remy-work audit; Gemini 3.1 Pro Q1 TRUE,
-- GO-WITH-EDITS server-side guard) — live tracking must not be
-- shareable on a trip that is no longer live.
--
-- Nothing auto-expires/completes a normal trip, so an old driver trip
-- stays 'matching' forever past departure_window_end. The lobby now
-- hides the tracking card for expired/cancelled/completed trips, but
-- the trip_live_positions insert/update RLS only checked creator +
-- driver_carpool mode — a direct API call could still start (or keep
-- refreshing) a live-location share days later on an expired trip, or
-- on a cancelled/completed one, readable by confirmed-participant
-- rows. Mirror the client semantics server-side: sharing is allowed
-- while boarding/in_progress (legitimately past the departure window)
-- or while matching/locked with the window still open. SELECT and
-- DELETE (stop sharing) policies are unchanged.
DROP POLICY IF EXISTS trip_live_positions_insert_creator ON public.trip_live_positions;
CREATE POLICY trip_live_positions_insert_creator
ON public.trip_live_positions
FOR INSERT
WITH CHECK (
  user_id = public.current_auth_user_id()
  AND EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = trip_live_positions.trip_id
      AND t.creator_id = public.current_auth_user_id()
      AND t.trip_mode = 'driver_carpool'
      AND (
        t.status IN ('boarding', 'in_progress')
        OR (
          t.status IN ('matching', 'locked')
          AND t.departure_window_end > now()
        )
      )
  )
);

DROP POLICY IF EXISTS trip_live_positions_update_creator ON public.trip_live_positions;
CREATE POLICY trip_live_positions_update_creator
ON public.trip_live_positions
FOR UPDATE
USING (user_id = public.current_auth_user_id())
WITH CHECK (
  user_id = public.current_auth_user_id()
  AND EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = trip_live_positions.trip_id
      AND t.creator_id = public.current_auth_user_id()
      AND t.trip_mode = 'driver_carpool'
      AND (
        t.status IN ('boarding', 'in_progress')
        OR (
          t.status IN ('matching', 'locked')
          AND t.departure_window_end > now()
        )
      )
  )
);
