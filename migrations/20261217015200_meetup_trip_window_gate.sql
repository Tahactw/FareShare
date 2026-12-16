-- 2026-12-17 — Remy (remy-work fresh hunt; Gemini 3.1 Pro Q1/Q2 TRUE,
-- GO-WITH-EDITS) — arrival/boarding must not mint co-presence proof on
-- a trip that is no longer live.
--
-- Nothing auto-expires a trip: an old matching/locked trip keeps its
-- status forever past departure_window_end. Lobby join
-- (reserve_trip_seat) and live tracking (20261216213000) already gate
-- on boarding/in_progress OR matching/locked with the window open,
-- but meetup did not: arrival is a direct participant UPDATE
-- (guard_participant_update allowed confirmed -> arrived_meetup with
-- no trip check) and board_trip_with_pin_status checked only
-- arrived_meetup + PIN. A rider who heard the PIN could self-arrive
-- and board days later on an expired trip (or after completion),
-- minting 'boarded' — the proof gating ratings, summary pay/share
-- counting, and tracking SELECT — for a ride that never happened.
-- Mirror the tracking predicate server-side in both writes. Legit
-- late arrival/boarding while boarding/in_progress (past the window)
-- and matching/locked inside the window are unchanged. A NULL window
-- fails closed server-side. The trip gate runs before PIN attempt
-- counting so a closed trip never burns lockout attempts.

CREATE OR REPLACE FUNCTION public.board_trip_with_pin_status(p_trip_id UUID, p_pin TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_pin TEXT;
  v_locked TIMESTAMPTZ;
  v_trip_status TEXT;
  v_window_end TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'not_authenticated';
  END IF;

  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN 'bad_format';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = v_uid
      AND status = 'arrived_meetup'
  ) THEN
    RETURN 'not_arrived';
  END IF;

  SELECT status, departure_window_end, boarding_pin
    INTO v_trip_status, v_window_end, v_pin
  FROM public.trips
  WHERE id = p_trip_id;

  IF NOT (
    v_trip_status IN ('boarding', 'in_progress')
    OR (
      v_trip_status IN ('matching', 'locked')
      AND v_window_end IS NOT NULL
      AND v_window_end > now()
    )
  ) THEN
    RETURN 'trip_closed';
  END IF;

  DELETE FROM public.boarding_pin_attempts
  WHERE updated_at < now() - interval '7 days';

  SELECT locked_until INTO v_locked
  FROM public.boarding_pin_attempts
  WHERE user_id = v_uid AND trip_id = p_trip_id;

  IF v_locked IS NOT NULL AND v_locked > now() THEN
    RETURN 'locked';
  END IF;

  IF v_pin IS NULL OR trim(v_pin) <> p_pin THEN
    INSERT INTO public.boarding_pin_attempts (user_id, trip_id, attempts)
    VALUES (v_uid, p_trip_id, 1)
    ON CONFLICT (user_id, trip_id) DO UPDATE SET
      attempts = CASE
        WHEN public.boarding_pin_attempts.locked_until IS NOT NULL
         AND public.boarding_pin_attempts.locked_until <= now()
        THEN 1
        ELSE public.boarding_pin_attempts.attempts + 1
      END,
      locked_until = CASE
        WHEN (
          CASE
            WHEN public.boarding_pin_attempts.locked_until IS NOT NULL
             AND public.boarding_pin_attempts.locked_until <= now()
            THEN 1
            ELSE public.boarding_pin_attempts.attempts + 1
          END
        ) >= 5
        THEN now() + interval '15 minutes'
        ELSE NULL
      END,
      updated_at = now();

    RETURN 'wrong_pin';
  END IF;

  UPDATE public.trip_participants
  SET status = 'boarded', boarded_at = now()
  WHERE trip_id = p_trip_id
    AND user_id = v_uid
    AND status = 'arrived_meetup';

  IF FOUND THEN
    DELETE FROM public.boarding_pin_attempts
    WHERE user_id = v_uid AND trip_id = p_trip_id;
    RETURN 'boarded';
  END IF;

  RETURN 'not_arrived';
END;
$$;

REVOKE ALL ON FUNCTION public.board_trip_with_pin_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.board_trip_with_pin_status(UUID, TEXT) TO authenticated;

-- Arrival write: same predicate, scoped to the confirmed ->
-- arrived_meetup transition only. Silent-pin pattern (as elsewhere in
-- this guard): a closed/expired trip keeps the old status and
-- arrived_at. Invoker RLS: verified participants can read
-- matching/locked/boarding/in_progress/completed trips; an unreadable
-- trip fails closed.
CREATE OR REPLACE FUNCTION public.guard_participant_update()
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
  NEW.trip_id := OLD.trip_id;
  NEW.user_id := OLD.user_id;
  NEW.intent_id := OLD.intent_id;
  NEW.role := OLD.role;
  NEW.seats_reserved := OLD.seats_reserved;
  -- Only self arrival is a direct write; every other transition is RPC.
  IF NOT (OLD.status = 'confirmed' AND NEW.status = 'arrived_meetup') THEN
    NEW.status := OLD.status;
    NEW.boarded_at := OLD.boarded_at;
    NEW.cancelled_at := OLD.cancelled_at;
    NEW.cancellation_reason := OLD.cancellation_reason;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = OLD.trip_id
      AND (
        t.status IN ('boarding', 'in_progress')
        OR (
          t.status IN ('matching', 'locked')
          AND t.departure_window_end IS NOT NULL
          AND t.departure_window_end > now()
        )
      )
  ) THEN
    NEW.status := OLD.status;
    NEW.arrived_at := OLD.arrived_at;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_participants_guard_update
  ON public.trip_participants;
CREATE TRIGGER trip_participants_guard_update
BEFORE UPDATE ON public.trip_participants
FOR EACH ROW EXECUTE FUNCTION public.guard_participant_update();
