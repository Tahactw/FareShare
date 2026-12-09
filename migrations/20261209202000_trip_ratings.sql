-- Real trip ratings: participants rate the trip creator (driver) after a trip.
-- Replaces the summary page's local-only rating stub. A trigger keeps
-- user_profiles.rating_avg / rating_count in sync for matching.

CREATE TABLE public.trip_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  rater_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  ratee_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  stars INT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trip_id, rater_id)
);

ALTER TABLE public.trip_ratings ENABLE ROW LEVEL SECURITY;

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
        AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded', 'completed')
    )
  );

CREATE POLICY trip_ratings_select_own ON public.trip_ratings
  FOR SELECT TO authenticated
  USING (
    rater_id = public.current_auth_user_id()
    OR ratee_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
  );

CREATE OR REPLACE FUNCTION public.recompute_profile_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.user_profiles p
  SET rating_avg = COALESCE(
        (SELECT ROUND(AVG(stars)::numeric, 2) FROM public.trip_ratings WHERE ratee_id = NEW.ratee_id),
        5.00
      ),
      rating_count = (SELECT COUNT(*) FROM public.trip_ratings WHERE ratee_id = NEW.ratee_id)
  WHERE p.user_id = NEW.ratee_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trip_ratings_recompute
  AFTER INSERT ON public.trip_ratings
  FOR EACH ROW
  EXECUTE FUNCTION public.recompute_profile_rating();

GRANT SELECT, INSERT ON TABLE public.trip_ratings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_ratings TO service_role;
GRANT EXECUTE ON FUNCTION public.recompute_profile_rating() TO authenticated, service_role;
