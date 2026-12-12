-- 2026-12-12 — Remy (remy-work)
-- The boolean boarding RPC collapsed lockout and other failures into FALSE,
-- causing the meetup client to show a false "wrong PIN" message during lockout.
-- Add a status-returning RPC, retain the boolean RPC as a compatibility wrapper,
-- and calculate locked_until from the new attempt count so an expired lock
-- resets to one attempt without immediately re-locking.

CREATE OR REPLACE FUNCTION public.board_trip_with_pin_status(p_trip_id UUID, p_pin TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_pin TEXT;
  v_locked TIMESTAMPTZ;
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

  DELETE FROM public.boarding_pin_attempts
  WHERE updated_at < now() - interval '7 days';

  SELECT locked_until INTO v_locked
  FROM public.boarding_pin_attempts
  WHERE user_id = v_uid AND trip_id = p_trip_id;

  IF v_locked IS NOT NULL AND v_locked > now() THEN
    RETURN 'locked';
  END IF;

  SELECT boarding_pin INTO v_pin
  FROM public.trips
  WHERE id = p_trip_id;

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

CREATE OR REPLACE FUNCTION public.board_trip_with_pin(p_trip_id UUID, p_pin TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  RETURN public.board_trip_with_pin_status(p_trip_id, p_pin) = 'boarded';
END;
$$;

REVOKE ALL ON FUNCTION public.board_trip_with_pin(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.board_trip_with_pin(UUID, TEXT) TO authenticated;
