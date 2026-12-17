-- 2026-12-17 — Remy (pr-watch70) — trip vehicle identity snapshot.
--
-- get_trip_vehicle (20261215210000) live-joined vehicles on
-- trips.vehicle_id, but a driver can edit vehicle identity fields
-- (make/model/year/color/plate) at any time from /driver/vehicles —
-- the edit sends the car back to pending review, yet nothing froze
-- what existing trips show. After riders joined (or after the trip
-- completed, when members keep plate access for safety reports), an
-- identity edit instantly swapped the car/plate every rider sees to
-- an UNVERIFIED car never approved for that trip, and let a completed
-- trip's safety-report plate be retroactively replaced.
--
-- Fix: snapshot the five identification fields onto the trip at
-- INSERT, server-side in guard_trip_write (every insert path,
-- client values overwritten), pinned on non-privileged UPDATE like
-- vehicle_id. get_trip_vehicle reads the snapshot, coalescing per
-- field to the live vehicle only for legacy rows with no snapshot.
-- Snapshot columns stay off the authenticated trips SELECT grant —
-- plate exposure remains RPC-only with the same membership gate.
-- Gemini 3.1 Pro review: Q1 TRUE, GO-WITH-EDITS (per-field
-- coalesce/backfill; pin only non-privileged updates).

ALTER TABLE public.trips
  ADD COLUMN IF NOT EXISTS vehicle_make TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_model TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_model_year INT,
  ADD COLUMN IF NOT EXISTS vehicle_color TEXT,
  ADD COLUMN IF NOT EXISTS vehicle_plate_number TEXT;

-- Backfill existing driver trips from the current vehicle row
-- (per field; a car already edited pre-migration backfills its
-- current identity — the original is unrecoverable, but from now
-- on it is frozen).
UPDATE public.trips t
   SET vehicle_make = COALESCE(t.vehicle_make, v.make),
       vehicle_model = COALESCE(t.vehicle_model, v.model),
       vehicle_model_year = COALESCE(t.vehicle_model_year, v.model_year),
       vehicle_color = COALESCE(t.vehicle_color, v.color),
       vehicle_plate_number = COALESCE(t.vehicle_plate_number, v.plate_number)
  FROM public.vehicles v
 WHERE v.id = t.vehicle_id
   AND t.trip_mode = 'driver_carpool'
   AND (t.vehicle_make IS NULL OR t.vehicle_model IS NULL
        OR t.vehicle_model_year IS NULL OR t.vehicle_color IS NULL
        OR t.vehicle_plate_number IS NULL);

CREATE OR REPLACE FUNCTION public.guard_trip_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  -- Vehicle identity snapshot (2026-12-17): freeze the car riders will
  -- be shown at publish time, server-side, for EVERY insert path
  -- (client, room-convert, service) — before the admin/service bypass
  -- below. Client-supplied snapshot values are always overwritten.
  IF TG_OP = 'INSERT' THEN
    IF NEW.trip_mode = 'driver_carpool' AND NEW.vehicle_id IS NOT NULL THEN
      SELECT v.make, v.model, v.model_year, v.color, v.plate_number
        INTO NEW.vehicle_make, NEW.vehicle_model, NEW.vehicle_model_year,
             NEW.vehicle_color, NEW.vehicle_plate_number
        FROM public.vehicles v
       WHERE v.id = NEW.vehicle_id;
    ELSE
      NEW.vehicle_make := NULL;
      NEW.vehicle_model := NULL;
      NEW.vehicle_model_year := NULL;
      NEW.vehicle_color := NULL;
      NEW.vehicle_plate_number := NULL;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND public.current_auth_user_id() IS NOT NULL AND NOT public.current_user_is_admin() THEN
    PERFORM set_config('fareshare.creation_guard', 'on', true);
    PERFORM public.check_and_log_creation(NEW.creator_id, 'trip');
    PERFORM set_config('fareshare.creation_guard', 'off', true);
  END IF;
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'matching';
    NEW.created_at := now();
    NEW.updated_at := now();
    IF NEW.departure_window_start < now() - interval '1 hour'
       OR NEW.departure_window_start > now() + interval '7 days' THEN
      RAISE EXCEPTION 'invalid_trip_window' USING ERRCODE = '23514';
    END IF;
    IF NEW.seats_available < 0 OR NEW.seats_available > NEW.total_seats
       OR coalesce(NEW.price_per_seat_egp, 0) < 0
       OR coalesce(NEW.estimated_total_fare_egp, 0) < 0
       OR NEW.departure_window_end <= NEW.departure_window_start THEN
      RAISE EXCEPTION 'invalid_trip' USING ERRCODE = '23514';
    END IF;
    IF NEW.trip_mode = 'driver_carpool' THEN
      IF NEW.vehicle_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.creator_id
          AND v.verification_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
      IF NOT public.has_active_driver_subscription(NEW.creator_id) THEN
        RAISE EXCEPTION 'driver_subscription_required' USING ERRCODE = '23514';
      END IF;
    ELSE
      NEW.vehicle_id := NULL;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.campus_meetup_points mp
      WHERE mp.id = NEW.meetup_point_id AND mp.campus_id = NEW.campus_id
        AND mp.is_active
    ) THEN
      RAISE EXCEPTION 'invalid_meetup_point' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: only meetup point (same campus, active) and forward status.
  NEW.id := OLD.id;
  NEW.campus_id := OLD.campus_id;
  NEW.creator_id := OLD.creator_id;
  NEW.trip_mode := OLD.trip_mode;
  NEW.vehicle_id := OLD.vehicle_id;
  NEW.vehicle_make := OLD.vehicle_make;
  NEW.vehicle_model := OLD.vehicle_model;
  NEW.vehicle_model_year := OLD.vehicle_model_year;
  NEW.vehicle_color := OLD.vehicle_color;
  NEW.vehicle_plate_number := OLD.vehicle_plate_number;
  NEW.destination_label := OLD.destination_label;
  NEW.destination_point := OLD.destination_point;
  NEW.route_polyline := OLD.route_polyline;
  NEW.estimated_distance_km := OLD.estimated_distance_km;
  NEW.departure_window_start := OLD.departure_window_start;
  NEW.departure_window_end := OLD.departure_window_end;
  NEW.max_wait_minutes := OLD.max_wait_minutes;
  NEW.total_seats := OLD.total_seats;
  NEW.seats_available := OLD.seats_available;
  NEW.gender_policy := OLD.gender_policy;
  NEW.price_per_seat_egp := OLD.price_per_seat_egp;
  NEW.estimated_total_fare_egp := OLD.estimated_total_fare_egp;
  NEW.actual_total_fare_egp := OLD.actual_total_fare_egp;
  NEW.boarding_pin := OLD.boarding_pin;
  NEW.share_token := OLD.share_token;
  NEW.created_at := OLD.created_at;
  IF NEW.meetup_point_id IS DISTINCT FROM OLD.meetup_point_id
     AND NOT EXISTS (
       SELECT 1 FROM public.campus_meetup_points mp
       WHERE mp.id = NEW.meetup_point_id AND mp.campus_id = OLD.campus_id
         AND mp.is_active
     ) THEN
    NEW.meetup_point_id := OLD.meetup_point_id;
  END IF;
  IF NOT (
    NEW.status = OLD.status
    OR (OLD.status = 'matching' AND NEW.status IN ('locked', 'cancelled'))
    OR (OLD.status = 'locked' AND NEW.status IN ('boarding', 'cancelled'))
    OR (OLD.status = 'boarding' AND NEW.status = 'in_progress')
    OR (OLD.status = 'in_progress' AND NEW.status = 'completed')
  ) THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$function$;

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
  SELECT COALESCE(t.vehicle_make, v.make),
         COALESCE(t.vehicle_model, v.model),
         COALESCE(t.vehicle_model_year, v.model_year),
         COALESCE(t.vehicle_color, v.color),
         COALESCE(t.vehicle_plate_number, v.plate_number)
  FROM public.trips t
  LEFT JOIN public.vehicles v ON v.id = t.vehicle_id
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
