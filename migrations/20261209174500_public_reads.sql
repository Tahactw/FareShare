-- Public browsing: visitors can read campuses, meetup points and open trips
-- (the landing page promises "شوف الرحلات الأول" before signing up).
GRANT SELECT ON public.campuses TO anon;
GRANT SELECT ON public.campus_meetup_points TO anon;
GRANT SELECT ON public.trips TO anon;

DROP POLICY IF EXISTS campuses_select_anon ON public.campuses;
CREATE POLICY campuses_select_anon ON public.campuses
  FOR SELECT TO anon USING (is_active = true);

DROP POLICY IF EXISTS meetup_points_select_anon ON public.campus_meetup_points;
CREATE POLICY meetup_points_select_anon ON public.campus_meetup_points
  FOR SELECT TO anon USING (is_active = true);

DROP POLICY IF EXISTS trips_select_anon_matching ON public.trips;
CREATE POLICY trips_select_anon_matching ON public.trips
  FOR SELECT TO anon USING (status = 'matching');
