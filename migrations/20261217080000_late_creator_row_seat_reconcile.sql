-- 2026-12-17 — Remy (pr-watch78, fresh driver-journey audit hunt;
-- Gemini 3.1 Pro Q1 TRUE, GO-WITH-EDITS seat-holding statuses +
-- window check; RLS-visibility edit verified instead of DEFINER —
-- see below) — late creator-row insert reset seats_available to
-- full capacity and oversold the trip.
--
-- guard_participant_insert (20261217073000) reconciles
-- seats_available to capacity - host seats when the creator's
-- host/driver participant row lands, ignoring riders who already
-- reserved. The trip is 'matching' and joinable in sonar the moment
-- its INSERT commits, while the creator row is a second PostgREST
-- request in both publish flows — and reserve_trip_seat never
-- requires the creator row to exist. So a rider reserving in that
-- gap (or a creator deliberately omitting/delaying the host row via
-- direct API) had their seats handed back: seats_available reset to
-- total_seats / 4-host, and reserve kept selling past the 4-slot
-- group / car passenger capacity. The guard also never checked
-- trip status/window, so a creator row could be minted 'confirmed'
-- on a cancelled/completed/expired trip.
--
-- Fix: recreate guard_participant_insert identical except
--   1. the reconcile UPDATE subtracts seats already held by
--      seat-holding participants (confirmed/arrived_meetup/boarded;
--      leave_trip sets cancelled and restores, requested/no_show/
--      completed hold no open seat), computed inside the UPDATE so
--      the trips row lock serializes against reserve_trip_seat's
--      FOR UPDATE (READ COMMITTED re-read sees the winner);
--   2. the UPDATE only matches a still-matching, window-open trip
--      and raises invalid_participant_insert otherwise — status
--      predicate inside the UPDATE closes the race vs a concurrent
--      status flip (publish flow inserts the host row immediately,
--      while matching, so no legit flow breaks).
-- SECURITY INVOKER kept deliberately: the sum runs under the
-- creator, and trip_participants_select_participant_or_creator lets
-- the trip creator read every participant row of their trip, so the
-- sum is complete; SECURITY DEFINER would make current_user the
-- function owner and trip the postgres bypass above. Admin/service
-- bypass unchanged (room-convert inserts as postgres).

CREATE OR REPLACE FUNCTION public.guard_participant_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_trip_mode TEXT;
  v_total_seats INT;
  v_capacity INT;
  v_host_seats INT;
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
    v_capacity := v_total_seats;
    v_host_seats := 0;
  ELSE
    v_capacity := 4;
    v_host_seats := NEW.seats_reserved;
  END IF;
  PERFORM set_config('fareshare.seat_reconcile', 'on', true);
  UPDATE public.trips
  SET seats_available = GREATEST(0, v_capacity - v_host_seats - COALESCE((
        SELECT sum(tp.seats_reserved)
        FROM public.trip_participants tp
        WHERE tp.trip_id = NEW.trip_id
          AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded')
      ), 0))
  WHERE id = NEW.trip_id
    AND status = 'matching'
    AND departure_window_end > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_participant_insert' USING ERRCODE = '23514';
  END IF;
  PERFORM set_config('fareshare.seat_reconcile', 'off', true);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_participants_guard_insert
  ON public.trip_participants;
CREATE TRIGGER trip_participants_guard_insert
BEFORE INSERT ON public.trip_participants
FOR EACH ROW EXECUTE FUNCTION public.guard_participant_insert();
