-- 2026-12-17 — Remy (pr-watch76) — guard_trip_write: verified-driver gate.
--
-- pr-watch75 NEXT QUEUE. The driver_carpool INSERT branch checked the
-- verified vehicle and the active subscription but never the creator's
-- user_profiles.driver_status. post_driver_offer / convert_room_to_trip
-- check it, and reserve_trip_seat re-checks it (20261217053000), so a
-- revoked (or never-verified) driver with a verified car + active
-- subscription publishing via stale tab / direct PostgREST created a
-- dead trip: shown in sonar with the verified snapshot, every join
-- rejected driver_car_under_review, one-active-trip slot occupied.
-- Fix: recreate guard_trip_write() verbatim from 20261217040000 plus a
-- driver_status='verified' check first in the driver_carpool INSERT
-- branch (FOR SHARE vs concurrent revoke; missing profile row fails
-- closed). Admin/service bypass unchanged (room-convert already checks
-- driver_status itself); rider_split and existing live trips untouched
-- (no draft state exists; UPDATE transitions deliberately not gated —
-- a live trip's members/chat survive a revoke, reserve gates new joins).
-- Gemini 3.1 Pro review: Q1 TRUE, GO-WITH-EDITS (check first, explicit
-- NOT FOUND, profile->vehicle lock order) — all applied.

CREATE OR REPLACE FUNCTION public.guard_trip_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_vehicle_seats INT;
  v_driver_status TEXT;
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
      -- Verified driver (2026-12-17): vehicle + subscription were checked
      -- but not user_profiles.driver_status, so a revoked/never-verified
      -- driver with a verified car and active subscription could publish
      -- (stale tab / direct PostgREST) a trip reserve_trip_seat then
      -- rejects for every rider (driver_car_under_review) — a dead trip
      -- occupying sonar and the one-active-trip slot. Room offer/convert
      -- already check this; direct INSERT now matches. Checked first
      -- (fail fast, profile -> vehicle lock order), FOR SHARE serializes
      -- against a concurrent admin revoke flip.
      SELECT up.driver_status INTO v_driver_status
      FROM public.user_profiles up
      WHERE up.user_id = NEW.creator_id
      FOR SHARE;
      IF NOT FOUND OR v_driver_status IS DISTINCT FROM 'verified' THEN
        RAISE EXCEPTION 'verified_driver_required' USING ERRCODE = '23514';
      END IF;
      -- Lock the car row for the rest of the transaction (20261217024000):
      -- a concurrent seat-count reduction must not slip between this
      -- capacity read and the trip insert.
      SELECT v.max_passenger_seats INTO v_vehicle_seats
      FROM public.vehicles v
      WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.creator_id
        AND v.verification_status = 'verified'
      FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
      IF NEW.total_seats > v_vehicle_seats THEN
        RAISE EXCEPTION 'seats_exceed_vehicle_capacity' USING ERRCODE = '23514';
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
