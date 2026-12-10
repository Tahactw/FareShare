-- Round 20 (2026-12-10): rider leave-trip RPC.
--
-- Until this round there was NO way for a rider to leave a trip: a rider
-- who changed plans kept their seat forever (reserve_trip_seat decrements
-- seats_available and nothing restores it). A rider cannot restore the
-- seats themselves — trips_update_creator is creator-only — so leaving
-- needs a SECURITY DEFINER function, same pattern as reserve_trip_seat.
--
-- Behaviour:
--   * Only while the trip is 'matching' or 'locked' (before boarding).
--   * Only the rider's own active reservation (confirmed / arrived_meetup);
--     the trip creator cannot "leave" — they cancel the trip from the lobby.
--   * Sets the participant row to 'cancelled' + cancelled_at (both columns
--     already exist in the schema; meetup/lobby treat them as inactive).
--   * While the trip is still 'matching', the reserved seats go back to
--     seats_available (capped at total_seats). While 'locked', booking is
--     already closed, so the count is left alone.
--   * The linked commute intent goes back to 'searching' so the rider can
--     match again — but ONLY if they have no other 'searching' intent, or
--     the partial unique index idx_one_active_intent_per_user would break.
CREATE OR REPLACE FUNCTION public.cancel_trip_reservation(p_trip_id UUID)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    v_user_id TEXT := public.current_auth_user_id();
    v_trip public.trips;
    v_participant public.trip_participants;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Trip not found';
    END IF;

    IF v_trip.status NOT IN ('matching', 'locked') THEN
        RAISE EXCEPTION 'Trip can no longer be left';
    END IF;

    IF v_trip.creator_id = v_user_id THEN
        RAISE EXCEPTION 'Trip creator cannot leave; cancel the trip instead';
    END IF;

    SELECT * INTO v_participant
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = v_user_id
      AND status IN ('confirmed', 'arrived_meetup')
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No active reservation found';
    END IF;

    UPDATE public.trip_participants
    SET status = 'cancelled',
        cancelled_at = NOW()
    WHERE id = v_participant.id;

    IF v_trip.status = 'matching' THEN
        UPDATE public.trips
        SET seats_available = LEAST(total_seats, seats_available + v_participant.seats_reserved),
            updated_at = NOW()
        WHERE id = p_trip_id;
    END IF;

    IF v_participant.intent_id IS NOT NULL THEN
        UPDATE public.commute_intents
        SET status = 'searching'
        WHERE id = v_participant.intent_id
          AND user_id = v_user_id
          AND status = 'matched'
          AND NOT EXISTS (
              SELECT 1 FROM public.commute_intents AS other
              WHERE other.user_id = v_user_id
                AND other.status = 'searching'
                AND other.id <> v_participant.intent_id
          );
    END IF;

    SELECT * INTO v_participant
    FROM public.trip_participants
    WHERE id = v_participant.id;

    RETURN v_participant;
END;
$function$;

ALTER FUNCTION public.cancel_trip_reservation(UUID)
  SET search_path = public, extensions;

GRANT EXECUTE ON FUNCTION public.cancel_trip_reservation(UUID)
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Round 20 follow-up (found by the R20 SDK probe, 17/20): re-joining after
-- leaving was impossible. trip_participants has UNIQUE (trip_id, user_id)
-- and the leave RPC keeps the row as 'cancelled', so reserve_trip_seat's
-- plain INSERT hit the unique constraint ("the write was refused") and the
-- rider could never re-book the same trip — even though the leave RPC had
-- just re-opened their intent for matching. Fix: reserve reactivates a
-- 'cancelled' row (back to 'confirmed', fresh seats/intent, boarding
-- fields cleared) instead of inserting; an already-active row now raises a
-- clean 'Already reserved' instead of a raw constraint error. Everything
-- else in the R18 version (gender/block/intent checks) is unchanged.
-- ---------------------------------------------------------------------------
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
