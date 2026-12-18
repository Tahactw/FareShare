-- Expired matching trips stop being world-readable (pr-watch
-- 2026-12-18, fresh audit hunt).
--
-- trips_select_anon_matching (20261209174500, public browsing) and
-- trips_select_authenticated_matching (20261210065000, parity for
-- unverified students) both allow SELECT on every
-- status = 'matching' trip with no departure-window condition.
-- Nothing auto-expires a matching trip, so a trip whose window
-- ended days ago stays readable by anyone with the public anon key
-- (or any unverified account) via direct PostgREST: creator_id,
-- exact destination_point, route_polyline, gender_policy and the
-- departure window — a student's home-area pattern, including
-- girls-only trips. Live at fix time: 3/3 matching trips were
-- window-ended and still anon-readable.
--
-- The home sonar already filters departure_window_end >= now()
-- client-side, so no client surface shows these rows; the policies
-- were simply wider than the product. Fix: both policies require
-- the departure window to still be open. The authenticated policy
-- keeps a creator exception so a creator whose verification lapsed
-- can still read their own matching trip (mine/lobby cleanup);
-- verified members keep reading every status through the verified
-- policy, and booking gates are untouched.

DROP POLICY IF EXISTS trips_select_anon_matching ON public.trips;
CREATE POLICY trips_select_anon_matching
ON public.trips
FOR SELECT
TO anon
USING (status = 'matching' AND departure_window_end > now());

DROP POLICY IF EXISTS trips_select_authenticated_matching ON public.trips;
CREATE POLICY trips_select_authenticated_matching
ON public.trips
FOR SELECT
TO authenticated
USING (
  status = 'matching'
  AND (
    departure_window_end > now()
    OR creator_id = public.current_auth_user_id()
  )
);
