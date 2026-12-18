-- Issue #954 (2026-12-18, Agent 1): one passenger could book seats on
-- many trips at once (ghost seats / mass no-shows).
--
-- Verified on main: reserve_trip_seat (20261217053000) checked
-- same-trip duplicate and own-trip, but had no other-active-trip
-- check; home/lobby send p_intent_id NULL so the one-intent rule did
-- not protect those paths either.
--
-- Fix: reserve_trip_seat gains a server-side one-active-trip rule and
-- an atomic switch:
--   * Reject 'already_active_trip:<trip_id>' when the caller is
--     creator of, or active participant (requested/confirmed/
--     arrived_meetup/boarded) on, another LIVE trip. Live mirrors
--     guard_one_active_trip: boarding/in_progress always,
--     matching/locked only while the window is open (an expired
--     matching trip never blocks). Target trip excluded, so
--     multi-seat on the same trip and rejoin-after-leave still work.
--   * The existing per-user advisory lock (same key as
--     guard_one_active_trip and leave_trip) serializes concurrent
--     bookings: two simultaneous reserves on different trips produce
--     exactly one winner.
--   * p_replace_trip_id (new, optional): atomic switch. All checks on
--     the new trip run first; only then is the old participation
--     released (seats restored, intent restored, system message) in
--     the same transaction, so a failed switch keeps the old seat.
--     Plain participants only: a live creator cannot switch away from
--     their own trip here (leave_trip owns transfer/driver-cancel);
--     they get already_active_trip pointing at their trip.
--   * Old 4-arg signature is dropped so no unguarded overload remains;
--     existing clients use named arguments and keep working.
--
-- Out of scope, flagged for Dash: convert_room_to_trip inserts room
-- members as participants without this check (blocking a whole room
-- because one member is booked elsewhere needs a product decision),
-- and guard_one_active_trip still lets a participant CREATE their own
-- trip (documented deliberate policy in tests/04-rpc-trips.mjs).
-- Coordinator applies this to Supabase; merging alone changes nothing.

DROP FUNCTION IF EXISTS public.reserve_trip_seat(UUID, INT, UUID, TEXT);

CREATE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL,
  p_replace_trip_id UUID DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id TEXT := public.current_auth_user_id();
  v_trip public.trips;
  v_profile public.user_profiles;
  v_participant public.trip_participants;
  v_intent public.commute_intents;
  v_creator_gender public.user_profiles.gender%TYPE;
  v_vehicle_status TEXT;
  v_creator_driver_status TEXT;
  v_active_trip_id UUID;
  v_replace_trip public.trips;
  v_replace_participant public.trip_participants;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_seats IS NULL OR p_seats < 1 OR p_seats > 3 THEN
    RAISE EXCEPTION 'Seats must be between 1 and 3';
  END IF;

  -- Serialize this user's reservations/room conversions (U -> trip).
  PERFORM pg_advisory_xact_lock(hashtext(v_user_id));

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF NOT FOUND OR v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching' THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;

  IF v_trip.departure_window_end < NOW() THEN
    RAISE EXCEPTION 'Trip departure window has ended';
  END IF;

  IF v_trip.seats_available < p_seats THEN
    RAISE EXCEPTION 'Insufficient seats available';
  END IF;

  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- One active trip per user (#954): reject if the caller is creator
  -- of, or an active participant on, ANOTHER live trip. "Live" mirrors
  -- guard_one_active_trip exactly: boarding/in_progress always,
  -- matching/locked only while the departure window is open. The user
  -- advisory lock above (same key as guard_one_active_trip/leave_trip)
  -- serializes concurrent bookings, so two simultaneous reserves on
  -- different trips produce exactly one winner. The target trip is
  -- excluded, preserving same-trip multi-seat and rejoin-after-leave.
  -- p_replace_trip_id names the one trip the caller explicitly wants
  -- to switch away from; it is validated and released below, after
  -- every check on the new trip has passed, in this same transaction
  -- (a failed switch therefore keeps the old seat).
  SELECT t.id INTO v_active_trip_id
  FROM public.trips t
  WHERE t.id <> p_trip_id
    AND (p_replace_trip_id IS NULL OR t.id <> p_replace_trip_id)
    AND (
      t.status IN ('boarding', 'in_progress')
      OR (t.status IN ('matching', 'locked')
          AND t.departure_window_end > NOW())
    )
    AND (
      t.creator_id = v_user_id
      OR EXISTS (
        SELECT 1 FROM public.trip_participants tp
        WHERE tp.trip_id = t.id
          AND tp.user_id = v_user_id
          AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
      )
    )
  ORDER BY t.created_at ASC
  LIMIT 1;
  IF v_active_trip_id IS NOT NULL THEN
    RAISE EXCEPTION 'already_active_trip:%', v_active_trip_id;
  END IF;

  -- Driver credentials are re-checked at reserve time (2026-12-17):
  -- publishing required a verified driver + verified car, but editing
  -- the car's identity (or an admin revoking vehicle/driver
  -- verification) flips it back to pending/rejected while the trip
  -- stays 'matching' — without this gate the trip keeps selling seats
  -- against the publish-time snapshot of a car that is no longer
  -- verified. FOR SHARE serializes against the concurrent identity
  -- edit / admin flip (their UPDATE takes the row lock; the waiting
  -- side re-reads under READ COMMITTED). Existing participants,
  -- chat and tracking are untouched; subscription state is
  -- deliberately not re-checked (cancelling leaves a live trip
  -- untouched by product decision).
  IF v_trip.trip_mode = 'driver_carpool' THEN
    SELECT v.verification_status INTO v_vehicle_status
    FROM public.vehicles v
    WHERE v.id = v_trip.vehicle_id
      AND v.driver_id = v_trip.creator_id
    FOR SHARE;
    SELECT up.driver_status INTO v_creator_driver_status
    FROM public.user_profiles up
    WHERE up.user_id = v_trip.creator_id
    FOR SHARE;
    IF v_vehicle_status IS DISTINCT FROM 'verified'
       OR v_creator_driver_status IS DISTINCT FROM 'verified' THEN
      RAISE EXCEPTION 'driver_car_under_review';
    END IF;
  END IF;

  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- A block in either direction with the creator OR any active
  -- participant bars the reservation.
  IF public.users_have_block(v_user_id, v_trip.creator_id) OR EXISTS (
    SELECT 1
    FROM public.trip_participants tp
    JOIN public.user_blocks b
      ON (b.blocker_id = v_user_id AND b.blocked_id = tp.user_id)
      OR (b.blocker_id = tp.user_id AND b.blocked_id = v_user_id)
    WHERE tp.trip_id = p_trip_id
      AND tp.user_id <> v_user_id
      AND tp.status NOT IN ('cancelled', 'completed', 'no_show')
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  IF p_intent_id IS NOT NULL THEN
    -- Lock the intent row: one searching intent, one spend.
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id FOR UPDATE;
    IF NOT FOUND OR v_intent.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Commute intent not owned by the caller';
    END IF;
    IF v_intent.status <> 'searching' THEN
      RAISE EXCEPTION 'Commute intent is no longer searching';
    END IF;
    SELECT gender INTO v_creator_gender FROM public.user_profiles WHERE user_id = v_trip.creator_id;
    IF v_intent.gender_policy = 'female_only' AND v_creator_gender IS DISTINCT FROM 'female' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
    IF v_intent.gender_policy = 'male_only' AND v_creator_gender IS DISTINCT FROM 'male' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
  END IF;

  -- Atomic switch (#954): every check on the new trip has passed, so
  -- now release the old booking in the same transaction. Only a plain
  -- participant can switch; a creator/driver must leave their own
  -- trip first (transfer/driver-cancel semantics live in leave_trip).
  IF p_replace_trip_id IS NOT NULL THEN
    IF p_replace_trip_id = p_trip_id THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    SELECT * INTO v_replace_trip FROM public.trips
    WHERE id = p_replace_trip_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'replace_trip_not_found';
    END IF;
    IF v_replace_trip.creator_id = v_user_id THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    SELECT * INTO v_replace_participant
    FROM public.trip_participants
    WHERE trip_id = p_replace_trip_id AND user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND
       OR v_replace_participant.status NOT IN ('requested', 'confirmed', 'arrived_meetup') THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    -- Restore the old trip's seats (rider rows only; a driver/host row
    -- never decremented seats_available) and restore the old intent.
    IF v_replace_participant.role <> 'driver' THEN
      UPDATE public.trips
      SET seats_available = LEAST(total_seats,
                                  seats_available + v_replace_participant.seats_reserved),
          updated_at = NOW()
      WHERE id = p_replace_trip_id;
    END IF;
    PERFORM public.restore_intent_after_leave(
      v_user_id, v_replace_participant.intent_id);
    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = NOW(),
        cancellation_reason = 'switched_trip'
    WHERE id = v_replace_participant.id;
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_replace_trip_id, v_user_id, 'system',
      'طالب بدّل مشواره وساب الجروب، ومكانه بقى فاضي.');
  END IF;

  UPDATE public.trips
  SET seats_available = seats_available - p_seats,
      updated_at = NOW()
  WHERE id = p_trip_id;

  SELECT * INTO v_participant
  FROM public.trip_participants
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
        role = 'rider',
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
    UPDATE public.commute_intents SET status = 'matched'
    WHERE id = p_intent_id AND user_id = v_user_id AND status = 'searching';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Commute intent is no longer searching';
    END IF;
  END IF;

  RETURN v_participant;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT, UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT, UUID)
  TO authenticated;
