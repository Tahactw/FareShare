-- 2026-12-17 — Remy (pr-watch, fresh driver-journey audit hunt; Gemini
-- 3.1 Pro Q1 TRUE, GO-WITH-EDITS null-safe/copy/lock-order audit).
-- Publishing a driver_carpool trip requires a verified driver and a
-- verified car (guard_trip_write INSERT), and riders are shown the
-- publish-time vehicle snapshot with a verified badge. But editing
-- the car's identity fields (make/model/year/color/plate, or raising
-- seats) flips vehicles.verification_status back to 'pending' via
-- guard_vehicle_write, and an admin can revoke vehicle/driver
-- verification at any time — while the trip stays 'matching' for the
-- rest of its window. reserve_trip_seat never re-checked either
-- credential, so the trip kept selling seats: publish with verified
-- car A, edit the plate to unverified car B, and new riders join
-- against car A's snapshot. Fix: reserve_trip_seat re-checks, for
-- driver_carpool only, that the trip's vehicle is still verified
-- (and still the creator's) and the creator is still a verified
-- driver, locking both rows FOR SHARE so a concurrent identity edit
-- or admin flip serializes instead of slipping past the check.
-- Existing participants/chat/tracking are untouched (no trip
-- cancellation), rider_split is unaffected, and subscription state
-- is deliberately not re-checked (cancelling a subscription leaves
-- a live trip untouched by product decision). Function recreated
-- identical to 20261211124500 except the two DECLAREs and the gate.
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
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
