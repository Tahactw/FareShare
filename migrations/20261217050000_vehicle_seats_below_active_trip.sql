-- 2026-12-17 — Remy (pr-watch, fresh driver-journey audit hunt; Gemini
-- 3.1 Pro Q1 TRUE, GO-WITH-EDITS vehicle-scoped check).
-- guard_trip_write's driver_carpool INSERT bounds total_seats by the
-- car's max_passenger_seats (20261217024000) and trip UPDATE pins
-- total_seats, but guard_vehicle_write let the driver reduce
-- max_passenger_seats afterwards while keeping 'verified' — publish a
-- 6-seat trip, shrink the car to 2 declared passenger seats, and
-- reserve_trip_seat keeps selling up to 6 rider seats the car no
-- longer declares. The capacity invariant was insert-time only.
-- Fix: a seats DECREASE below a live trip's total_seats (same vehicle)
-- is refused. Expired matching/locked trips do not block (they can no
-- longer start, trip-lifecycle), boarding/in_progress always block.
-- Race: trip INSERT takes the vehicle row FOR SHARE and this UPDATE
-- takes it FOR UPDATE, so the two serialize on the vehicle row; the
-- waiting side re-reads under READ COMMITTED and sees the winner.
-- Decrease-only: raising seats back toward compliance (or editing
-- other fields on a legacy already-below row) is never trapped.
-- Function recreated identical to 20261212093500 except the new check.
CREATE OR REPLACE FUNCTION public.guard_vehicle_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;

  NEW.is_default := TRUE;

  IF TG_OP = 'INSERT' THEN
    NEW.verification_status := 'pending';
    RETURN NEW;
  END IF;

  IF NEW.max_passenger_seats < OLD.max_passenger_seats
     AND EXISTS (
       SELECT 1
       FROM public.trips t
       WHERE t.vehicle_id = NEW.id
         AND t.creator_id = NEW.driver_id
         AND t.trip_mode = 'driver_carpool'
         AND t.total_seats > NEW.max_passenger_seats
         AND (
           t.status IN ('boarding', 'in_progress')
           OR (
             t.status IN ('matching', 'locked')
             AND t.departure_window_end > now()
           )
         )
     ) THEN
    RAISE EXCEPTION 'seats_below_active_trip' USING ERRCODE = '23514';
  END IF;

  IF NEW.make IS DISTINCT FROM OLD.make
     OR NEW.model IS DISTINCT FROM OLD.model
     OR NEW.model_year IS DISTINCT FROM OLD.model_year
     OR NEW.color IS DISTINCT FROM OLD.color
     OR NEW.plate_number IS DISTINCT FROM OLD.plate_number
     OR NEW.max_passenger_seats > OLD.max_passenger_seats THEN
    NEW.verification_status := 'pending';
  ELSE
    NEW.verification_status := OLD.verification_status;
  END IF;

  RETURN NEW;
END;
$$;
