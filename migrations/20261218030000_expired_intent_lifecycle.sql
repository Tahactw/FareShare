-- Issue #955 (2026-12-18, Agent 1): expired search intent became a
-- zombie blocking new requests, and expired intents could still be
-- matched/booked.
--
-- Verified on main: commute/new tried a direct client UPDATE to
-- 'expired' that guard_intent_update rejects (client may only do
-- searching->cancelled/matched) and ignored the error, so the row
-- stayed 'searching' holding idx_one_active_intent_per_user.
-- find_matching_trips and reserve_trip_seat never checked intent
-- expiry at all.
--
-- Fix:
--   1. expire_my_searching_intent(p_intent_id): the one legitimate
--      expiry path. SECURITY DEFINER (guard bypasses postgres),
--      own intent only, searching only, and only when actually
--      expired by the server clock: effective expiry =
--      LEAST(expires_at, departure_window_end) <= now() (same
--      definition the client and restore_intent_after_leave use).
--      Returns TRUE when it expired the row, FALSE when the intent
--      is still valid / not searching / not owned — a still-valid
--      intent can never be expired early, and no revival/extension
--      path is opened (all other columns stay pinned by the guard).
--      Row lock serializes against reserve's intent lock.
--   2. find_matching_trips raises 'intent_expired' for an expired
--      intent (STABLE: check only).
--   3. reserve_trip_seat raises 'intent_expired' inside its intent
--      block, after the row lock. Function otherwise identical to
--      20261218020000 (#954).
-- restore_intent_after_leave and the one-searching constraint are
-- untouched. Coordinator applies to Supabase; merging alone is inert.

CREATE OR REPLACE FUNCTION public.expire_my_searching_intent(p_intent_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_intent public.commute_intents%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  SELECT * INTO v_intent FROM public.commute_intents
  WHERE id = p_intent_id AND user_id = v_uid
  FOR UPDATE;
  IF NOT FOUND OR v_intent.status <> 'searching' THEN
    RETURN FALSE;
  END IF;
  IF LEAST(COALESCE(v_intent.expires_at, v_intent.departure_window_end),
           COALESCE(v_intent.departure_window_end, v_intent.expires_at)) > NOW() THEN
    RETURN FALSE;
  END IF;
  UPDATE public.commute_intents SET status = 'expired'
  WHERE id = p_intent_id AND user_id = v_uid AND status = 'searching';
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_my_searching_intent(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expire_my_searching_intent(UUID)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.find_matching_trips(p_intent_id UUID)
RETURNS TABLE (
    trip_id UUID,
    score NUMERIC,
    seats_available INT,
    departure_window_start TIMESTAMPTZ,
    price_per_seat_egp NUMERIC,
    destination_label TEXT,
    trip_mode TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $function$
DECLARE
    v_caller_id TEXT := public.current_auth_user_id();
    v_intent public.commute_intents%ROWTYPE;
    v_caller_gender public.user_profiles.gender%TYPE;
    v_caller_faculty public.user_profiles.faculty%TYPE;
BEGIN
    SELECT ci.*
    INTO v_intent
    FROM public.commute_intents AS ci
    WHERE ci.id = p_intent_id
      AND ci.user_id = v_caller_id
      AND ci.status = 'searching';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Commute intent not found, not owned by the caller, or not searching';
    END IF;

    -- Expired intents are not live (#955): effective expiry is the
    -- earlier of expires_at and the departure window end, matching
    -- the client and restore_intent_after_leave's boundary
    -- (<= now() is expired). STABLE function: check only, no write;
    -- expire_my_searching_intent owns the actual expiry.
    IF LEAST(COALESCE(v_intent.expires_at, v_intent.departure_window_end),
             COALESCE(v_intent.departure_window_end, v_intent.expires_at)) <= NOW() THEN
        RAISE EXCEPTION 'intent_expired';
    END IF;

    SELECT up.gender, up.faculty
    INTO v_caller_gender, v_caller_faculty
    FROM public.user_profiles AS up
    WHERE up.user_id = v_caller_id;

    RETURN QUERY
    WITH eligible AS (
        SELECT
            t.id AS matched_trip_id,
            t.seats_available AS matched_seats_available,
            t.departure_window_start AS matched_departure_window_start,
            t.price_per_seat_egp AS matched_price_per_seat_egp,
            t.destination_label AS matched_destination_label,
            t.trip_mode AS matched_trip_mode,
            LEAST(
                ST_Distance(t.destination_point, v_intent.destination_point),
                COALESCE(
                    CASE
                        WHEN t.route_polyline IS NOT NULL THEN
                            ST_Distance(t.route_polyline, v_intent.destination_point)
                    END,
                    ST_Distance(t.destination_point, v_intent.destination_point)
                )
            )::NUMERIC AS distance_m,
            (
                ABS(
                    EXTRACT(
                        EPOCH FROM (
                            t.departure_window_start - v_intent.departure_window_start
                        )
                    )
                ) / 60.0
            )::NUMERIC AS start_difference_minutes,
            creator.rating_avg AS creator_rating_avg,
            creator.faculty AS creator_faculty
        FROM public.trips AS t
        LEFT JOIN public.user_profiles AS creator
            ON creator.user_id = t.creator_id
        WHERE t.campus_id = v_intent.campus_id
          AND t.status = 'matching'
          AND t.seats_available >= v_intent.seats_needed
          AND t.departure_window_start <= v_intent.departure_window_end
          AND t.departure_window_end >= v_intent.departure_window_start
          AND t.departure_window_end >= NOW()
          -- Dead driver trips (2026-12-17 audit): car/driver revoked
          -- or re-pended after publishing kept the verified badge in
          -- sonar while reserve always rejected. Mirror reserve:
          -- driver_carpool only while driver + its vehicle verified
          -- (subscription deliberately not re-checked).
          AND (
              t.trip_mode <> 'driver_carpool'
              OR (
                  creator.driver_status = 'verified'
                  AND EXISTS (SELECT 1 FROM public.vehicles v
                              WHERE v.id = t.vehicle_id
                                AND v.verification_status = 'verified')
              )
          )
          AND (
              v_intent.preferred_mode = 'either'
              OR t.trip_mode = v_intent.preferred_mode
          )
          AND (
              t.gender_policy = 'any'
              OR (t.gender_policy = 'female_only' AND v_caller_gender = 'female')
              OR (t.gender_policy = 'male_only' AND v_caller_gender = 'male')
          )
          AND (
              v_intent.gender_policy = 'any'
              OR (v_intent.gender_policy = 'female_only' AND creator.gender = 'female')
              OR (v_intent.gender_policy = 'male_only' AND creator.gender = 'male')
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.user_blocks AS b
              WHERE (
                  b.blocker_id = v_caller_id
                  AND b.blocked_id = t.creator_id
              )
              OR (
                  b.blocker_id = t.creator_id
                  AND b.blocked_id = v_caller_id
              )
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.trip_participants AS tp
              JOIN public.user_blocks AS b
                ON (b.blocker_id = v_caller_id AND b.blocked_id = tp.user_id)
                OR (b.blocker_id = tp.user_id AND b.blocked_id = v_caller_id)
              WHERE tp.trip_id = t.id
                AND tp.user_id <> v_caller_id
                AND tp.status NOT IN ('cancelled', 'completed', 'no_show')
          )
          AND (
              ST_DWithin(
                  t.destination_point,
                  v_intent.destination_point,
                  2500
              )
              OR (
                  t.route_polyline IS NOT NULL
                  AND ST_DWithin(
                      t.route_polyline,
                      v_intent.destination_point,
                      1500
                  )
              )
          )
    ),
    scored AS (
        SELECT
            e.*,
            (
                0.45 * (1 - LEAST(e.distance_m / 2500, 1))
                + 0.30 * (
                    1 - LEAST(e.start_difference_minutes / 120, 1)
                )
                + 0.15 * (
                    COALESCE(e.creator_rating_avg, 0)::NUMERIC / 5
                )
                + 0.10 * (
                    CASE
                        WHEN e.creator_faculty = v_caller_faculty THEN 1
                    ELSE 0
                    END
                )
            )::NUMERIC AS match_score
        FROM eligible AS e
    )
    SELECT
        s.matched_trip_id,
        s.match_score,
        s.matched_seats_available::INT,
        s.matched_departure_window_start,
        s.matched_price_per_seat_egp::NUMERIC,
        s.matched_destination_label::TEXT,
        s.matched_trip_mode::TEXT
    FROM scored AS s
    ORDER BY s.match_score DESC
    LIMIT 20;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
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
    -- Expired intents cannot be booked with (#955), even via direct
    -- API. Same effective-expiry definition as find_matching_trips;
    -- the intent row lock above serializes this against a concurrent
    -- expire_my_searching_intent, so exactly one of them wins.
    IF LEAST(COALESCE(v_intent.expires_at, v_intent.departure_window_end),
             COALESCE(v_intent.departure_window_end, v_intent.expires_at)) <= NOW() THEN
      RAISE EXCEPTION 'intent_expired';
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
