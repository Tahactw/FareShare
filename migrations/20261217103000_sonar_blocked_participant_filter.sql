-- 2026-12-17 audit: sonar showed trips reserve_trip_seat always rejects.
-- find_matching_trips filtered blocks against the creator only, while
-- reserve_trip_seat bars a block with ANY active participant — a trip
-- whose rider (not creator) had a block with the viewer appeared in the
-- sonar and hard-failed on join. Mirror the reserve predicate here, and
-- add trips_with_blocked_participant so the /home browse list (which
-- cannot read trip_participants pre-join under RLS) can hide the same
-- trips instead of offering a dead join.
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
          AND t.departure_window_end >= NOW()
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

CREATE OR REPLACE FUNCTION public.trips_with_blocked_participant(p_trip_ids UUID[])
RETURNS TABLE (trip_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT t.id
  FROM public.trips t
  WHERE t.id = ANY (p_trip_ids)
    AND public.current_auth_user_id() IS NOT NULL
    AND (
      public.users_have_block(public.current_auth_user_id(), t.creator_id)
      OR EXISTS (
        SELECT 1
        FROM public.trip_participants tp
        JOIN public.user_blocks b
          ON (b.blocker_id = public.current_auth_user_id() AND b.blocked_id = tp.user_id)
          OR (b.blocker_id = tp.user_id AND b.blocked_id = public.current_auth_user_id())
        WHERE tp.trip_id = t.id
          AND tp.user_id <> public.current_auth_user_id()
          AND tp.status NOT IN ('cancelled', 'completed', 'no_show')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.trips_with_blocked_participant(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trips_with_blocked_participant(UUID[]) TO authenticated;
