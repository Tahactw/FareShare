-- FareShare write hardening: prevent sonar squatting through backdated or
-- 10-year departure windows, absurd 999999 EGP prices, and multi-MB JSONB or
-- polyline payloads. Clients normally create departure windows in
-- now..now + 30 minutes and quote prices in tens of EGP; these caps are
-- deliberately generous for legitimate trips, routes, fares, and metadata.

BEGIN;

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_price_range;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_price_range
  CHECK (price_per_seat_egp IS NULL OR price_per_seat_egp BETWEEN 0 AND 5000);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_est_fare_range;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_est_fare_range
  CHECK (estimated_total_fare_egp IS NULL OR estimated_total_fare_egp BETWEEN 0 AND 20000);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_act_fare_range;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_act_fare_range
  CHECK (actual_total_fare_egp IS NULL OR actual_total_fare_egp BETWEEN 0 AND 20000);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_distance_range;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_distance_range
  CHECK (estimated_distance_km IS NULL OR estimated_distance_km BETWEEN 0 AND 1500);

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_window_duration;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_window_duration
  CHECK (
    departure_window_end - departure_window_start <= interval '24 hours'
    AND departure_window_end > departure_window_start
  );

ALTER TABLE public.trips DROP CONSTRAINT IF EXISTS chk_trips_polyline_points;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_polyline_points
  CHECK (
    route_polyline IS NULL
    OR extensions.st_npoints(route_polyline::extensions.geometry) <= 1000
  );

ALTER TABLE public.commute_intents DROP CONSTRAINT IF EXISTS chk_intents_max_wait;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_max_wait
  CHECK (max_wait_minutes BETWEEN 5 AND 60);

ALTER TABLE public.commute_intents DROP CONSTRAINT IF EXISTS chk_intents_window_duration;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_window_duration
  CHECK (
    departure_window_end - departure_window_start <= interval '24 hours'
    AND departure_window_end > departure_window_start
  );

ALTER TABLE public.commute_intents DROP CONSTRAINT IF EXISTS chk_intents_expires_bound;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_expires_bound
  CHECK (expires_at <= departure_window_end + interval '7 days');

ALTER TABLE public.settlements DROP CONSTRAINT IF EXISTS chk_settlements_gross_range;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_gross_range
  CHECK (gross_amount_egp BETWEEN 0 AND 20000);

ALTER TABLE public.settlements DROP CONSTRAINT IF EXISTS chk_settlements_breakdown_size;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_breakdown_size
  CHECK (octet_length(calculation_breakdown::text) <= 8192);

ALTER TABLE public.verification_submissions DROP CONSTRAINT IF EXISTS chk_verification_metadata_size;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verification_metadata_size
  CHECK (octet_length(extracted_metadata::text) <= 8192);

ALTER TABLE public.vehicles DROP CONSTRAINT IF EXISTS chk_vehicles_model_year;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_model_year
  CHECK (model_year BETWEEN 1960 AND 2100);

ALTER TABLE public.departure_room_messages DROP CONSTRAINT IF EXISTS chk_room_offer_price_range;
ALTER TABLE public.departure_room_messages
  ADD CONSTRAINT chk_room_offer_price_range
  CHECK (offer_price_egp IS NULL OR offer_price_egp BETWEEN 0 AND 5000);

ALTER TABLE public.departure_room_messages DROP CONSTRAINT IF EXISTS chk_room_offer_seats_range;
ALTER TABLE public.departure_room_messages
  ADD CONSTRAINT chk_room_offer_seats_range
  CHECK (offer_seats IS NULL OR offer_seats BETWEEN 1 AND 6);

-- ---------- 6. Trips: direct creator writes are bounded ---------------
CREATE OR REPLACE FUNCTION public.guard_trip_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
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
$$;
DROP TRIGGER IF EXISTS trips_guard_write ON public.trips;
CREATE TRIGGER trips_guard_write
BEFORE INSERT OR UPDATE ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.guard_trip_write();

CREATE OR REPLACE FUNCTION public.guard_intent_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  NEW.created_at := now();
  IF NEW.departure_window_start < now() - interval '1 hour'
     OR NEW.departure_window_start > now() + interval '7 days' THEN
    RAISE EXCEPTION 'invalid_intent_window' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS commute_intents_guard_insert ON public.commute_intents;
CREATE TRIGGER commute_intents_guard_insert
BEFORE INSERT ON public.commute_intents
FOR EACH ROW EXECUTE FUNCTION public.guard_intent_insert();

COMMIT;