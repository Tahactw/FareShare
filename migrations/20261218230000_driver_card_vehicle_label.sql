-- Issue #952 (home pre-join card parity): the matches sheet driver
-- card shows the car (make/model/color) from get_trip_sheet_enrichment,
-- but the home trip card reads get_trip_members, which never returned
-- a vehicle label — so the same pre-join trust check on home showed
-- rating/badges with no car. Add vehicle_label to get_trip_members
-- for the driver row of a driver_carpool trip only, built from the
-- trip's vehicle snapshot exactly like the enrichment RPC. Make/
-- model/color only: never plate, phone, email, or documents (plate
-- stays members-only via get_trip_vehicle). Caller gates are
-- unchanged from 20261218130000 (verified student, unrestricted,
-- member or open matching window + gender policy + block check).
-- Coordinator: apply before/with the #952 PR deploy; the client
-- tolerates the column being absent (card just omits the car line).

DROP FUNCTION IF EXISTS public.get_trip_members(UUID);
CREATE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (user_id TEXT, full_name TEXT, faculty TEXT, role TEXT,
               seats_reserved INT, status TEXT, avatar_key TEXT,
               rating_avg NUMERIC, rating_count INT,
               completed_driver_trips INT,
               student_verified BOOLEAN, driver_verified BOOLEAN,
               vehicle_verified BOOLEAN, vehicle_label TEXT)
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
         ), FALSE),
         CASE
           WHEN tp.role = 'driver'
            AND (SELECT trip_mode FROM trip) = 'driver_carpool'
            AND (SELECT vehicle_make FROM trip) IS NOT NULL
           THEN TRIM(CONCAT_WS(' ',
                  (SELECT vehicle_make FROM trip),
                  (SELECT vehicle_model FROM trip),
                  (SELECT vehicle_color FROM trip)))
           ELSE NULL
         END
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
