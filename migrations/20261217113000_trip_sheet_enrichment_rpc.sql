-- 2026-12-17 audit: matches sonar sheet enrichment dead in prod.
-- Client queried non-existent `profiles` table for driver name/faculty
-- (real table user_profiles, RLS own/admin) and `vehicles` (RLS
-- own/admin) for make/model/color, so pre-join sheet never showed
-- driver/car in production. Narrow SECURITY DEFINER RPC: only
-- matching, window-open, seats-available trips the caller could join
-- (gender policy checked against caller), snapshot make/model/color
-- only — never plate, phone, or documents. Driver name is first
-- name + last initial pre-join (Gemini 3.1 Pro review 2026-12-17).
CREATE OR REPLACE FUNCTION public.get_trip_sheet_enrichment(p_trip_ids UUID[])
RETURNS TABLE (
    trip_id UUID,
    gender_policy TEXT,
    total_seats INT,
    vehicle_label TEXT,
    driver_name TEXT,
    driver_faculty TEXT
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
    WHERE up.user_id = v_caller_id;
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
        CASE WHEN t.trip_mode = 'driver_carpool' THEN creator.faculty ELSE NULL END
    FROM public.trips AS t
    LEFT JOIN public.user_profiles AS creator
        ON creator.user_id = t.creator_id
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

REVOKE ALL ON FUNCTION public.get_trip_sheet_enrichment(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trip_sheet_enrichment(UUID[]) TO authenticated;
