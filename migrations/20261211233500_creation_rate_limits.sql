-- FareShare creation churn: one-active rules limit concurrency, not sequence.
-- A student can repeatedly create and leave/delete trips, create and cancel
-- intents, or create and leave rooms through join_or_create_room. Deleting a
-- solo matching trip also erases row-count evidence. This private ledger keeps
-- creation history independently of live rows, while remaining transactional:
-- failed creations roll back their ledger entries. The limit of 10 creations
-- per user, per kind, per rolling hour is deliberately generous for normal use.
-- Leaving, deleting, and cancelling remain unlimited.

BEGIN;

CREATE TABLE IF NOT EXISTS public.creation_rate_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('trip', 'intent', 'room')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS creation_rate_log_user_kind_created_at_idx
  ON public.creation_rate_log (user_id, kind, created_at);

CREATE INDEX IF NOT EXISTS creation_rate_log_created_at_idx
  ON public.creation_rate_log (created_at);

ALTER TABLE public.creation_rate_log ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.creation_rate_log FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_and_log_creation(p_user_id text, p_kind text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_count bigint;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('trip', 'intent', 'room') THEN
    RAISE EXCEPTION 'invalid_creation_kind' USING ERRCODE = '23514';
  END IF;

  -- Authorization (current_user here is the function owner, so it cannot
  -- distinguish callers): allow self-logging, service/direct-SQL contexts
  -- (no JWT claims, or service_role claim), and guard-trigger calls, which
  -- set a transaction-local flag PostgREST callers cannot set. The flag is
  -- what lets rooms-convert log the creation against the driver creator
  -- when the converting caller is a different member.
  IF NOT (
    p_user_id = public.current_auth_user_id()
    OR coalesce(current_setting('fareshare.creation_guard', true), '') = 'on'
    OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
    OR (current_setting('request.jwt.claims', true)::jsonb ->> 'role') = 'service_role'
  ) THEN
    RAISE EXCEPTION 'creation_log_forbidden' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_user_id || ':' || p_kind));

  DELETE FROM public.creation_rate_log
  WHERE created_at < now() - interval '1 day';

  SELECT count(*)
  INTO v_count
  FROM public.creation_rate_log
  WHERE user_id = p_user_id
    AND kind = p_kind
    AND created_at > now() - interval '1 hour';

  IF v_count >= 10 THEN
    RAISE EXCEPTION '%', p_kind || '_creation_rate_limited'
      USING ERRCODE = '23514';
  END IF;

  INSERT INTO public.creation_rate_log (user_id, kind)
  VALUES (p_user_id, p_kind);
END;
$function$;

REVOKE ALL ON FUNCTION public.check_and_log_creation(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_and_log_creation(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_trip_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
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
$function$;

DROP TRIGGER IF EXISTS trips_guard_write ON public.trips;
CREATE TRIGGER trips_guard_write
  BEFORE INSERT OR UPDATE ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_trip_write();

CREATE OR REPLACE FUNCTION public.guard_intent_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' AND public.current_auth_user_id() IS NOT NULL AND NOT public.current_user_is_admin() THEN
    PERFORM set_config('fareshare.creation_guard', 'on', true);
    PERFORM public.check_and_log_creation(NEW.user_id, 'intent');
    PERFORM set_config('fareshare.creation_guard', 'off', true);
  END IF;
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
$function$;

DROP TRIGGER IF EXISTS commute_intents_guard_insert ON public.commute_intents;
CREATE TRIGGER commute_intents_guard_insert
  BEFORE INSERT ON public.commute_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_intent_insert();

CREATE OR REPLACE FUNCTION public.guard_room_creation_rate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
BEGIN
  IF public.current_auth_user_id() IS NOT NULL AND NOT public.current_user_is_admin() THEN
    PERFORM set_config('fareshare.creation_guard', 'on', true);
    PERFORM public.check_and_log_creation(NEW.admin_user_id, 'room');
    PERFORM set_config('fareshare.creation_guard', 'off', true);
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS departure_rooms_guard_creation_rate ON public.departure_rooms;
CREATE TRIGGER departure_rooms_guard_creation_rate
  BEFORE INSERT ON public.departure_rooms
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_room_creation_rate();

COMMIT;