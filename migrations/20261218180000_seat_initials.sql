-- Issue #993: pre-join sheet seat initials + verification badge.
-- Extends get_trip_sheet_enrichment (20261218130000) with seat_initials:
-- first letter only for each occupied seat, under the exact same
-- verified-student caller gate. No full names, phones, or documents.
-- Coordinator: apply before/with the #993 PR deploy; the client
-- tolerates the column being absent (falls back to the person icon).

DROP FUNCTION IF EXISTS public.get_trip_sheet_enrichment(UUID[]);
CREATE FUNCTION public.get_trip_sheet_enrichment(p_trip_ids UUID[])
RETURNS TABLE (
    trip_id UUID,
    gender_policy TEXT,
    total_seats INT,
    vehicle_label TEXT,
    driver_name TEXT,
    driver_faculty TEXT,
    driver_avatar_key TEXT,
    driver_rating_avg NUMERIC,
    driver_rating_count INT,
    driver_completed_trips INT,
    driver_student_verified BOOLEAN,
    driver_verified BOOLEAN,
    vehicle_verified BOOLEAN,
    seat_initials TEXT[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
    v_caller_id TEXT := public.current_auth_user_id();
    v_caller_gender TEXT;
BEGIN
    IF v_caller_id IS NULL OR p_trip_ids IS NULL THEN
        RETURN;
    END IF;
    SELECT up.gender INTO v_caller_gender
    FROM public.user_profiles AS up
    WHERE up.user_id = v_caller_id
      AND up.student_status = 'verified'
      AND (up.restricted_until IS NULL OR up.restricted_until <= NOW());
    IF v_caller_gender IS NULL THEN
        RETURN;
    END IF;
    RETURN QUERY
    SELECT
        t.id,
        t.gender_policy,
        t.total_seats,
        CASE
            WHEN t.trip_mode = 'driver_carpool'
             AND t.vehicle_make IS NOT NULL
            THEN TRIM(CONCAT_WS(' ', t.vehicle_make, t.vehicle_model, t.vehicle_color))
            ELSE NULL
        END,
        CASE
            WHEN t.trip_mode = 'driver_carpool' AND creator.full_name IS NOT NULL
            THEN CASE
                WHEN split_part(TRIM(creator.full_name), ' ', 2) = ''
                THEN split_part(TRIM(creator.full_name), ' ', 1)
                ELSE split_part(TRIM(creator.full_name), ' ', 1) || ' '
                     || LEFT(split_part(TRIM(creator.full_name), ' ', 2), 1) || '.'
            END
            ELSE NULL
        END,
        CASE WHEN t.trip_mode = 'driver_carpool' THEN creator.faculty ELSE NULL END,
        CASE WHEN t.trip_mode = 'driver_carpool' THEN creator.avatar_key ELSE NULL END,
        CASE
            WHEN t.trip_mode = 'driver_carpool' AND creator.rating_count > 0
            THEN creator.rating_avg
            ELSE NULL
        END,
        CASE WHEN t.trip_mode = 'driver_carpool' THEN creator.rating_count ELSE NULL END,
        CASE
            WHEN t.trip_mode = 'driver_carpool' THEN (
                SELECT COUNT(*)::INT
                FROM public.trips AS done
                WHERE done.creator_id = t.creator_id
                  AND done.trip_mode = 'driver_carpool'
                  AND done.status = 'completed'
            )
            ELSE NULL
        END,
        CASE
            WHEN t.trip_mode = 'driver_carpool'
            THEN COALESCE(creator.student_status = 'verified', FALSE)
            ELSE NULL
        END,
        CASE
            WHEN t.trip_mode = 'driver_carpool'
            THEN COALESCE(creator.driver_status = 'verified', FALSE)
            ELSE NULL
        END,
        CASE
            WHEN t.trip_mode = 'driver_carpool'
            THEN COALESCE(veh.verification_status = 'verified', FALSE)
            ELSE NULL
        END,
        -- #993: first letter only per occupied seat (creator first,
        -- repeated for seats_reserved > 1). No names/phones pre-join.
        COALESCE((
            SELECT ARRAY_AGG(initial ORDER BY is_creator DESC, joined_order, seat_no)
            FROM (
                SELECT
                    LEFT(TRIM(up.full_name), 1) AS initial,
                    tp.user_id = t.creator_id AS is_creator,
                    tp.id AS joined_order,
                    gs.seat_no
                FROM public.trip_participants AS tp
                JOIN public.user_profiles AS up ON up.user_id = tp.user_id
                CROSS JOIN LATERAL generate_series(1, tp.seats_reserved) AS gs(seat_no)
                WHERE tp.trip_id = t.id
                  AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded')
                  AND TRIM(up.full_name) <> ''
            ) AS seats
        ), ARRAY[]::TEXT[])
    FROM public.trips AS t
    LEFT JOIN public.user_profiles AS creator
        ON creator.user_id = t.creator_id
    LEFT JOIN public.vehicles AS veh
        ON veh.id = t.vehicle_id
       AND veh.driver_id = t.creator_id
    WHERE t.id = ANY (p_trip_ids[1:20])
      AND t.status = 'matching'
      AND t.seats_available > 0
      AND t.departure_window_end >= NOW()
      AND (
          t.gender_policy = 'any'
          OR (t.gender_policy = 'female_only' AND v_caller_gender = 'female')
          OR (t.gender_policy = 'male_only' AND v_caller_gender = 'male')
      );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_trip_sheet_enrichment(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_sheet_enrichment(UUID[]) TO authenticated;
