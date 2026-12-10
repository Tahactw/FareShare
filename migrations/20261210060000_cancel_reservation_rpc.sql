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
