-- Round 20 follow-up (found by the R20 SDK probe, 17/20): re-joining after
-- leaving was impossible. trip_participants has UNIQUE (trip_id, user_id)
-- and the leave RPC (20261210060000) keeps the row as 'cancelled', so
-- reserve_trip_seat's plain INSERT hit the unique constraint ("the write
-- was refused") and the rider could never re-book the same trip — even
-- though the leave RPC had just re-opened their intent for matching.
--
-- Fix: reserve reactivates a 'cancelled' row (back to 'confirmed', fresh
-- seats/intent, boarding fields cleared) instead of inserting; an
-- already-active row now raises a clean 'Already reserved' instead of a
-- raw constraint error. Everything else in the R18 version (gender /
-- block / intent checks) is unchanged.
--
-- NOTE: this lives in its own file because 20261210060000 was already
-- applied by the first R20 deploy — an applied migration file must never
-- be edited; the backend may skip (or reject) a changed file.
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
  v_user_id TEXT := public.current_auth_user_id();
  v_trip public.trips;
  v_profile public.user_profiles;
  v_participant public.trip_participants;
  v_intent public.commute_intents;
  v_creator_gender public.user_profiles.gender%TYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching' THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;

  IF v_trip.seats_available < p_seats THEN
    RAISE EXCEPTION 'Insufficient seats available';
  END IF;

  -- (a) The creator already travels on their own trip; reserving a rider
  -- seat on it would create a bogus self-payment row in the summary.
  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- (b) Gender policy of the trip must admit the caller.
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- (c) A block in either direction bars the reservation.
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = v_user_id AND b.blocked_id = v_trip.creator_id)
       OR (b.blocker_id = v_trip.creator_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  -- (d) The intent, when given, must be the caller's own, and its gender
  -- policy must admit the trip creator.
  IF p_intent_id IS NOT NULL THEN
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id;
    IF NOT FOUND OR v_intent.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Commute intent not owned by the caller';
    END IF;
    SELECT gender INTO v_creator_gender FROM public.user_profiles WHERE user_id = v_trip.creator_id;
    IF v_intent.gender_policy = 'female_only' AND v_creator_gender IS DISTINCT FROM 'female' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
    IF v_intent.gender_policy = 'male_only' AND v_creator_gender IS DISTINCT FROM 'male' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
  END IF;

  UPDATE public.trips
  SET seats_available = seats_available - p_seats,
      updated_at = NOW()
  WHERE id = p_trip_id;

  -- Round 20: a rider who left keeps a 'cancelled' participant row (UNIQUE
  -- trip_id+user_id), so a plain INSERT can never re-book them. Reactivate
  -- that row instead; an already-active row is a clean error, not a raw
  -- constraint violation.
  SELECT * INTO v_participant FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = v_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_participant.status <> 'cancelled' THEN
      RAISE EXCEPTION 'Already reserved a seat on this trip';
    END IF;
    UPDATE public.trip_participants
    SET intent_id = p_intent_id,
        seats_reserved = p_seats,
        dropoff_label = p_dropoff_label,
        status = 'confirmed',
        arrived_at = NULL,
        boarded_at = NULL,
        cancelled_at = NULL,
        cancellation_reason = NULL
    WHERE id = v_participant.id
    RETURNING * INTO v_participant;
  ELSE
    INSERT INTO public.trip_participants (trip_id, user_id, intent_id, role, seats_reserved, dropoff_label, status)
    VALUES (p_trip_id, v_user_id, p_intent_id, 'rider', p_seats, p_dropoff_label, 'confirmed')
    RETURNING * INTO v_participant;
  END IF;

  IF p_intent_id IS NOT NULL THEN
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$function$;

ALTER FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT)
  SET search_path = public, extensions;
