-- 2026-12-12 ~06:35 EET — Remy (remy-work): boarding_pin_attempts had
-- unbounded RPC writes. board_trip_with_pin inserted an attempt row on
-- a wrong PIN without checking the trip exists or the caller is a
-- participant, and the table has no foreign keys and no prune — any
-- authenticated account could loop random trip UUIDs + a wrong PIN and
-- insert unlimited rows (free-tier DB fill). Live: 0 attempts, 1 trip,
-- 0 arrived participants — preventive. (Push-subscription candidate
-- audited first: already capped at 10 per user with a guard trigger.)
--
-- Fix: gate on an arrived_meetup participant row before any write —
-- exactly the condition the RPC's own boarding UPDATE already requires,
-- captain included (the captain is a participant who arrives, then
-- boards with the PIN), so no legit flow changes. Non-arrived callers
-- get the same false as a wrong PIN, with zero writes. FKs cascade so
-- attempt rows die with their trip/profile, and rows older than 7 days
-- are pruned opportunistically on legit calls.

ALTER TABLE public.boarding_pin_attempts
  ADD CONSTRAINT boarding_pin_attempts_trip_fk
  FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE CASCADE;
ALTER TABLE public.boarding_pin_attempts
  ADD CONSTRAINT boarding_pin_attempts_user_fk
  FOREIGN KEY (user_id) REFERENCES public.user_profiles(user_id)
  ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_boarding_pin_attempts_updated
  ON public.boarding_pin_attempts (updated_at);

CREATE OR REPLACE FUNCTION public.board_trip_with_pin(
  p_trip_id UUID, p_pin TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_pin TEXT;
  v_locked TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN FALSE;
  END IF;
  -- Only an arrived participant can board, so only they can record a
  -- PIN attempt. Everyone else (random trip UUIDs, non-participants,
  -- not-yet-arrived members) gets false with no write.
  IF NOT EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id AND user_id = v_uid
      AND status = 'arrived_meetup'
  ) THEN
    RETURN FALSE;
  END IF;
  DELETE FROM public.boarding_pin_attempts
  WHERE updated_at < now() - interval '7 days';
  SELECT locked_until INTO v_locked FROM public.boarding_pin_attempts
  WHERE user_id = v_uid AND trip_id = p_trip_id;
  IF v_locked IS NOT NULL AND v_locked > now() THEN
    RETURN FALSE;
  END IF;
  SELECT boarding_pin INTO v_pin FROM public.trips WHERE id = p_trip_id;
  IF v_pin IS NULL OR trim(v_pin) <> p_pin THEN
    INSERT INTO public.boarding_pin_attempts (user_id, trip_id, attempts)
    VALUES (v_uid, p_trip_id, 1)
    ON CONFLICT (user_id, trip_id) DO UPDATE SET
      attempts = CASE
        WHEN public.boarding_pin_attempts.locked_until IS NOT NULL
             AND public.boarding_pin_attempts.locked_until <= now()
        THEN 1 ELSE public.boarding_pin_attempts.attempts + 1 END,
      locked_until = CASE
        WHEN public.boarding_pin_attempts.attempts + 1 >= 5
        THEN now() + interval '15 minutes' ELSE NULL END,
      updated_at = now();
    RETURN FALSE;
  END IF;
  UPDATE public.trip_participants
  SET status = 'boarded', boarded_at = now()
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status = 'arrived_meetup';
  IF FOUND THEN
    DELETE FROM public.boarding_pin_attempts
    WHERE user_id = v_uid AND trip_id = p_trip_id;
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  TO authenticated;
