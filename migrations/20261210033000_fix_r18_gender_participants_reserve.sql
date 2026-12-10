-- Round 18 (2026-12-10): fix gender matching, participant inserts, reserve hardening.
-- All three items were live-proven by SDK probes in R18 before this migration:
--  1. find_matching_trips compared gender_policy ('any'|'female_only'|'male_only')
--     directly to user_profiles.gender ('male'|'female'|'unspecified'), so a
--     'female_only'/'male_only' trip or intent could NEVER match anyone — the
--     "ستات بس / رجالة بس" option in /commute/new silently did nothing.
--  2. trip_participants has NO insert policy (only select + update), so the
--     split_host row that startSplitLobby() inserts directly was RLS-denied:
--     "ابدأ لوبي تقسيم جديد" failed for every rider since launch, leaving an
--     orphaned trip behind. The driver_carpool offer flow (R17) never inserted
--     a driver row either, so a driver could not read/send lobby chat and had
--     no ownParticipant in /meetup (RLS chat policies require a participant row).
--  3. reserve_trip_seat (SECURITY DEFINER) never re-checked gender policy,
--     blocks, or intent ownership, so a direct RPC call could bypass the
--     find_matching_trips filters (e.g. join a "ستات بس" trip as a man, or
--     join despite a block in either direction).

-- ---------------------------------------------------------------------------
-- 1. find_matching_trips: compare gender_policy against the matching gender
--    value explicitly. 'unspecified' matches nothing restricted.
--    (Function body reproduced verbatim from the init migration + the
--    SECURITY DEFINER / search_path alters in 20261209180000 and
--    20261209203000; only the two gender conditions change.)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 2. reserve_trip_seat: enforce the same rules the matcher enforces, so a
--    direct RPC call cannot bypass them. New checks, before any write:
--    (a) the caller may not reserve a seat on their own trip;
--    (b) the trip's gender_policy must admit the caller's gender;
--    (c) no user_blocks row may exist between caller and trip creator;
--    (d) p_intent_id, when given, must belong to the caller, and the intent's
--        gender_policy must admit the trip creator's gender.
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
AS $$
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

  INSERT INTO public.trip_participants (trip_id, user_id, intent_id, role, seats_reserved, dropoff_label, status)
  VALUES (p_trip_id, v_user_id, p_intent_id, 'rider', p_seats, p_dropoff_label, 'confirmed')
  RETURNING * INTO v_participant;

  IF p_intent_id IS NOT NULL THEN
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. trip_participants: the missing INSERT policy. Only the trip creator may
--    insert their own participant row (split_host for rider_split, driver
--    for driver_carpool — both flows create the row right after the trip).
--    Riders still join exclusively through reserve_trip_seat (SECURITY
--    DEFINER), so no wider insert surface is opened.
--    Table-level INSERT is already granted to authenticated/anon (init
--    migration); only the RLS policy was missing.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS trip_participants_insert_creator_own ON public.trip_participants;
CREATE POLICY trip_participants_insert_creator_own
ON public.trip_participants
FOR INSERT
WITH CHECK (
  user_id = public.current_auth_user_id()
  AND EXISTS (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_participants.trip_id
      AND t.creator_id = public.current_auth_user_id()
  )
);
