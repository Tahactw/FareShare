-- 2026-12-17 — Remy (pr-watch77 audit; Gemini 3.1 Pro Q1 TRUE,
-- GO-WITH-EDITS reconcile-on-host-insert) — rider-split seat capacity.
--
-- trips.total_seats CHECK 1..6 exists for driver cars (up to 6
-- passenger seats), but guard_trip_write's rider_split INSERT branch
-- only nulled vehicle_id: a direct PostgREST insert could publish a
-- rider_split trip with total_seats=6, seats_available=5; the host row
-- (seats_reserved=1) plus reserve_trip_seat's seats_available-only
-- check then admitted 5 more seats — 6 seats in the exactly-4-slot
-- student group (lobby slots, sonar, fare split all assume 4). Even
-- at total_seats=4, seats_available=4 with a host reserving 3
-- overfilled to 7. Driver publish likewise trusted the client to set
-- seats_available = total_seats.
--
-- Fix, non-admin direct inserts only (room-convert/admin/service
-- bypass above the INSERT branch is unchanged — locked room splits
-- keep total_seats = final member count, seats_available=0):
--   * rider_split: total_seats := 4, seats_available <= 3 (host >= 1).
--   * driver_carpool: seats_available := total_seats.
--   * guard_participant_insert: creator row role must match trip mode
--     (split_host/driver), driver seats_reserved pinned to 1, and the
--     trip's seats_available reconciled to capacity - host seats
--     (rider_split capacity 4; driver passenger seats exclude the
--     driver row) via a transaction-local GUC that lets
--     guard_trip_write's UPDATE branch pass seats_available through
--     for exactly that write. Gemini edit: clamping at trip insert
--     alone cannot see host seats_reserved (row not yet inserted).
-- leave_trip restores LEAST(total_seats, ...) so the pinned total
-- also caps restores. Function bodies otherwise verbatim from
-- 20261217063000 (guard_trip_write) and the security-audit
-- guard_participant_insert.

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
      -- All passenger seats start open at publish (2026-12-17): the
      -- driver's own participant row is not a passenger seat, and both
      -- publish flows insert seats_available = total_seats. Pin it so a
      -- direct insert cannot publish a silently under-filled car.
      NEW.seats_available := NEW.total_seats;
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
      -- Rider-split group is exactly 4 slots (2026-12-17): total_seats
      -- CHECK 1..6 exists for driver cars, but nothing pinned a direct
      -- rider_split insert to 4 — total_seats=6/seats_available=5 let
      -- reserve_trip_seat (seats_available-only check) admit 6 seats
      -- into a 4-slot lobby/fare split. Host takes at least 1 seat, so
      -- at most 3 start open; guard_participant_insert reconciles the
      -- exact remainder when the host row lands. Room-convert inserts
      -- locked splits as postgres and bypasses above, unchanged.
      NEW.total_seats := 4;
      NEW.seats_available := LEAST(NEW.seats_available, 3);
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
  -- Seat reconcile (2026-12-17): guard_participant_insert sets this
  -- transaction-local GUC to write the exact seats_available remainder
  -- when the creator's host/driver row lands; every other non-admin
  -- update keeps seats_available pinned. PostgREST cannot set custom
  -- GUCs, so direct API updates cannot reach this branch.
  IF coalesce(current_setting('fareshare.seat_reconcile', true), '') <> 'on' THEN
    NEW.seats_available := OLD.seats_available;
  END IF;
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

-- Creator self-insert must match the trip mode and reconcile the
-- trip's open seats to the exact remainder (see header). Reserve /
-- room-convert participant inserts run as postgres and bypass.
CREATE OR REPLACE FUNCTION public.guard_participant_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_trip_mode TEXT;
  v_total_seats INT;
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.status <> 'confirmed' OR NEW.role NOT IN ('split_host', 'driver') THEN
    RAISE EXCEPTION 'invalid_participant_insert' USING ERRCODE = '23514';
  END IF;
  SELECT t.trip_mode, t.total_seats INTO v_trip_mode, v_total_seats
  FROM public.trips t
  WHERE t.id = NEW.trip_id;
  IF NOT FOUND
     OR (v_trip_mode = 'rider_split' AND NEW.role <> 'split_host')
     OR (v_trip_mode = 'driver_carpool' AND NEW.role <> 'driver') THEN
    RAISE EXCEPTION 'invalid_participant_insert' USING ERRCODE = '23514';
  END IF;
  NEW.arrived_at := NULL;
  NEW.boarded_at := NULL;
  NEW.cancelled_at := NULL;
  NEW.cancellation_reason := NULL;
  IF v_trip_mode = 'driver_carpool' THEN
    -- The driver row is not a passenger seat.
    NEW.seats_reserved := 1;
    PERFORM set_config('fareshare.seat_reconcile', 'on', true);
    UPDATE public.trips
    SET seats_available = v_total_seats
    WHERE id = NEW.trip_id;
    PERFORM set_config('fareshare.seat_reconcile', 'off', true);
  ELSE
    PERFORM set_config('fareshare.seat_reconcile', 'on', true);
    UPDATE public.trips
    SET seats_available = GREATEST(0, 4 - NEW.seats_reserved)
    WHERE id = NEW.trip_id;
    PERFORM set_config('fareshare.seat_reconcile', 'off', true);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_participants_guard_insert
  ON public.trip_participants;
CREATE TRIGGER trip_participants_guard_insert
BEFORE INSERT ON public.trip_participants
FOR EACH ROW EXECUTE FUNCTION public.guard_participant_insert();

-- The reconcile UPDATE above runs as the creator (SECURITY INVOKER),
-- and authenticated holds column-level UPDATE on trips only for
-- (meetup_point_id, status, updated_at). Grant seats_available too:
-- guard_trip_write pins it to OLD on every non-admin update unless
-- the transaction-local fareshare.seat_reconcile GUC is on, which
-- only guard_participant_insert sets (PostgREST cannot set custom
-- GUCs), so direct API writes still cannot move seats_available.
GRANT UPDATE (seats_available) ON public.trips TO authenticated;
