-- Issue #952: premium driver trust card before riding.
--
-- Before this, the pre-join surfaces showed no real trust signal:
-- get_trip_sheet_enrichment returned name/faculty/car only, and
-- get_trip_members returned name/faculty/role/photo only. The lobby
-- tried a direct user_profiles embed for rating_avg, but profile RLS
-- is own-or-admin, so another member's rating was always empty.
--
-- This extends the two existing restricted SECURITY DEFINER RPCs
-- (no public profile reads are opened) with rating, completed
-- driver-trip count, and verification badges, under the same caller
-- restrictions as before. Honesty rule: user_profiles.rating_avg
-- defaults to 5.00 with rating_count = 0, so rating_avg is returned
-- as NULL whenever rating_count = 0 — a new driver must never show a
-- fake 5.0. Phone, email, documents, and plate are never returned
-- here; the plate stays members-only via get_trip_vehicle.
--
-- One deliberate tightening, noted for review: the enrichment RPC
-- previously only required the caller to have a gender on file. It
-- now requires the same verified, unrestricted student caller as
-- get_trip_members, since it now also returns the driver photo key
-- and rating. Callers who could actually join already satisfy this.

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
    vehicle_verified BOOLEAN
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
        END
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


DROP FUNCTION IF EXISTS public.get_trip_members(UUID);
CREATE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (user_id TEXT, full_name TEXT, faculty TEXT, role TEXT,
               seats_reserved INT, status TEXT, avatar_key TEXT,
               rating_avg NUMERIC, rating_count INT,
               completed_driver_trips INT,
               student_verified BOOLEAN, driver_verified BOOLEAN,
               vehicle_verified BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH caller AS (
    SELECT user_id, gender FROM public.user_profiles
    WHERE user_id = public.current_auth_user_id()
      AND student_status = 'verified'
      AND (restricted_until IS NULL OR restricted_until <= now())
  ), trip AS (
    SELECT t.*,
      (t.creator_id = (SELECT user_id FROM caller)
       OR EXISTS (SELECT 1 FROM public.trip_participants cp
                  WHERE cp.trip_id = t.id
                    AND cp.user_id = (SELECT user_id FROM caller)
                    AND cp.status <> 'cancelled')) AS is_member
    FROM public.trips t WHERE t.id = p_trip_id
  )
  SELECT tp.user_id,
         CASE WHEN (SELECT is_member FROM trip) THEN up.full_name
              ELSE split_part(TRIM(up.full_name), ' ', 1) END,
         up.faculty, tp.role, tp.seats_reserved, tp.status, up.avatar_key,
         CASE WHEN up.rating_count > 0 THEN up.rating_avg ELSE NULL END,
         up.rating_count,
         (SELECT COUNT(*)::INT FROM public.trips done
           WHERE done.creator_id = tp.user_id
             AND done.trip_mode = 'driver_carpool'
             AND done.status = 'completed'),
         up.student_status = 'verified',
         up.driver_status = 'verified',
         COALESCE(tp.role = 'driver' AND EXISTS (
           SELECT 1 FROM public.vehicles veh
           WHERE veh.id = (SELECT vehicle_id FROM trip)
             AND veh.driver_id = tp.user_id
             AND veh.verification_status = 'verified'
         ), FALSE)
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND EXISTS (SELECT 1 FROM caller)
    AND (
      (SELECT is_member FROM trip)
      OR (
        (SELECT status FROM trip) = 'matching'
        AND (SELECT seats_available FROM trip) > 0
        AND (SELECT departure_window_end FROM trip) > now()
        AND ((SELECT gender_policy FROM trip) = 'any'
          OR ((SELECT gender_policy FROM trip) = 'female_only'
              AND (SELECT gender FROM caller) = 'female')
          OR ((SELECT gender_policy FROM trip) = 'male_only'
              AND (SELECT gender FROM caller) = 'male'))
        AND NOT EXISTS (
          SELECT 1 FROM public.user_blocks b
          WHERE (b.blocker_id = (SELECT user_id FROM caller)
                 AND (b.blocked_id = (SELECT creator_id FROM trip)
                      OR b.blocked_id IN (SELECT user_id FROM public.trip_participants
                                          WHERE trip_id = p_trip_id AND status <> 'cancelled')))
             OR (b.blocked_id = (SELECT user_id FROM caller)
                 AND (b.blocker_id = (SELECT creator_id FROM trip)
                      OR b.blocker_id IN (SELECT user_id FROM public.trip_participants
                                          WHERE trip_id = p_trip_id AND status <> 'cancelled')))
        )
      )
    )
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;
REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;
