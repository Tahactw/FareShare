-- 2026-12-15 — Remy (pr-watch) — trip vehicle identification for riders.
-- vehicles RLS is own/admin SELECT only, so TripLiveTracking's direct
-- vehicles query returned no row for riders: the Uber-style car card
-- (color/make/model/plate) was dead code for exactly the people who
-- need it to identify the car at the meetup; only the driver saw his
-- own car. This RPC exposes ONLY the identification fields, ONLY for
-- a driver_carpool trip, ONLY to its creator, an admin, or a member
-- whose participation is live (confirmed/arrived_meetup/boarded) or
-- completed (plate may be needed for a post-trip safety report).
-- Cancelled/requested/no_show participants and pre-join sonar browsers
-- get no row — the sonar card copy («بيانات عربيته مش بيظهروا هنا»)
-- stays true. No driver_id/photo/verification fields leave the DB.

CREATE OR REPLACE FUNCTION public.get_trip_vehicle(p_trip_id UUID)
RETURNS TABLE (
  make TEXT,
  model TEXT,
  model_year INT,
  color TEXT,
  plate_number TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT v.make, v.model, v.model_year, v.color, v.plate_number
  FROM public.trips t
  JOIN public.vehicles v ON v.id = t.vehicle_id
  WHERE t.id = p_trip_id
    AND t.trip_mode = 'driver_carpool'
    AND public.current_auth_user_id() IS NOT NULL
    AND (
      t.creator_id = public.current_auth_user_id()
      OR public.current_user_is_admin()
      OR EXISTS (
        SELECT 1
        FROM public.trip_participants tp
        WHERE tp.trip_id = t.id
          AND tp.user_id = public.current_auth_user_id()
          AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded', 'completed')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.get_trip_vehicle(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_vehicle(UUID) TO authenticated;
