-- 2026-12-18 — Agent 2, Squad 1 (issue #950): a driver's live
-- location must disappear the moment the trip ends.
--
-- Verified on origin/main before this change: writes to
-- trip_live_positions were status/window-guarded
-- (20261216213000_tracking_trip_window_guard.sql), but the SELECT
-- policy from 20261215160000_trip_live_tracking.sql only required a
-- fresh row (15 minutes) + driver_carpool + membership/ownership —
-- no trips.status or departure-window condition. And nothing
-- server-side deleted the row when a trip was cancelled/completed:
-- deletion relied on the driver's client (stop/arrival/unmount).
-- So if the driver's phone died, the app was closed, or the other
-- party ended the trip, every member could keep reading the
-- driver's last exact location for up to 15 minutes after the
-- relationship ended.
--
-- Fix, mirroring the write guard exactly:
-- 1. SELECT: members may read only while the trip is actually live
--    (boarding/in_progress, or matching/locked with the departure
--    window still open) and the row is fresh. The sharing driver
--    (row owner who is still the trip creator) may always read
--    their own row; the existing DELETE policy already lets them
--    always delete it.
-- 2. A trigger on trips deletes the position row in the same
--    transaction that moves the trip to cancelled/completed, and
--    also if creator_id ever changes away from the sharer (the
--    departing-driver leave path cancels the trip, which the status
--    branch covers; the creator branch is defense in depth for any
--    other transfer path). Every trip-ending path writes trips, so
--    no path can skip this.
-- 3. One-time cleanup of rows already stranded on ended/expired
--    trips or owned by someone who is no longer the creator.

DROP POLICY IF EXISTS trip_live_positions_select_members ON public.trip_live_positions;
CREATE POLICY trip_live_positions_select_members
ON public.trip_live_positions
FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = trip_live_positions.trip_id
      AND t.trip_mode = 'driver_carpool'
      AND (
        -- The sharing driver always sees their own row.
        (
          trip_live_positions.user_id = public.current_auth_user_id()
          AND t.creator_id = public.current_auth_user_id()
        )
        OR (
          -- Members: fresh row, live trip, active membership.
          trip_live_positions.updated_at > now() - interval '15 minutes'
          AND (
            t.status IN ('boarding', 'in_progress')
            OR (
              t.status IN ('matching', 'locked')
              AND t.departure_window_end > now()
            )
          )
          AND public.check_trip_participant(
                trip_live_positions.trip_id,
                public.current_auth_user_id(),
                ARRAY['confirmed', 'arrived_meetup', 'boarded']
              )
        )
      )
  )
);

CREATE OR REPLACE FUNCTION public.delete_live_position_on_trip_end()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IN ('cancelled', 'completed')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    DELETE FROM public.trip_live_positions
    WHERE trip_id = NEW.id;
  END IF;
  IF OLD.creator_id IS DISTINCT FROM NEW.creator_id THEN
    DELETE FROM public.trip_live_positions
    WHERE trip_id = NEW.id
      AND user_id IS DISTINCT FROM NEW.creator_id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_live_position_on_trip_end() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_live_position_on_trip_end() FROM anon;
REVOKE ALL ON FUNCTION public.delete_live_position_on_trip_end() FROM authenticated;

DROP TRIGGER IF EXISTS trips_delete_live_position_on_end ON public.trips;
CREATE TRIGGER trips_delete_live_position_on_end
AFTER UPDATE OF status, creator_id ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.delete_live_position_on_trip_end();

-- Remediate rows stranded before this guard existed.
DELETE FROM public.trip_live_positions AS p
USING public.trips AS t
WHERE t.id = p.trip_id
  AND (
    t.status IN ('cancelled', 'completed')
    OR (
      t.status IN ('matching', 'locked')
      AND t.departure_window_end <= now()
    )
    OR p.user_id IS DISTINCT FROM t.creator_id
  );
