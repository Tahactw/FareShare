-- Rating gate: only a rider who actually boarded may rate the creator.
--
-- trip_ratings_insert_participant (20261209202000) allowed participant
-- statuses confirmed/arrived_meetup/boarded/completed with no trip-status
-- or time condition. Joining a matching trip makes a rider 'confirmed'
-- immediately, so anyone could join a driver's trip, cast a permanent
-- 1-star (or 5-star for a friend) rating that immediately recomputes
-- user_profiles.rating_avg/rating_count, then leave and repeat on the
-- next trip -- rating bombing/boosting before any ride happens.
--
-- 'boarded' is the proof of co-presence: it is only set by
-- board_trip_with_pin after the rider arrives at the meetup and enters
-- the captain's PIN. 'completed' stays allowed for the future lifecycle
-- (no UI transition sets it yet). Settlements deliberately keep the
-- wider set: cash can legitimately change hands at the curb before
-- boarding, and settled needs the second party's confirmation.
-- Live at fix time: 0 ratings, 0 boarded participants -- preventive.

DROP POLICY IF EXISTS trip_ratings_insert_participant ON public.trip_ratings;

CREATE POLICY trip_ratings_insert_participant ON public.trip_ratings
  FOR INSERT TO authenticated
  WITH CHECK (
    rater_id = public.current_auth_user_id()
    AND ratee_id <> rater_id
    AND EXISTS (
      SELECT 1 FROM public.trips t
      WHERE t.id = trip_id AND t.creator_id = trip_ratings.ratee_id
    )
    AND EXISTS (
      SELECT 1 FROM public.trip_participants tp
      WHERE tp.trip_id = trip_ratings.trip_id
        AND tp.user_id = trip_ratings.rater_id
        AND tp.status IN ('boarded', 'completed')
    )
  );
