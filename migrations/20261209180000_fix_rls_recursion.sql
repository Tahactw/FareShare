-- Fix: RLS policies that EXISTS-query public.user_profiles (including the
-- user_profiles policy querying itself) trigger Postgres error 42P17
-- "infinite recursion detected in policy for relation user_profiles".
-- Replace those subqueries with SECURITY DEFINER helpers that read the
-- caller's profile without re-entering RLS.

CREATE OR REPLACE FUNCTION public.current_user_is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE user_id = public.current_auth_user_id()
      AND 'admin' = ANY(role_flags)
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_verified()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE user_id = public.current_auth_user_id()
      AND student_status = 'verified'
  );
$$;

GRANT EXECUTE ON FUNCTION public.current_user_is_admin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_is_verified() TO anon, authenticated, service_role;

ALTER FUNCTION public.find_matching_trips(UUID) SECURITY DEFINER;
ALTER FUNCTION public.find_matching_trips(UUID) SET search_path = public;

DROP POLICY IF EXISTS user_profiles_select_own_or_admin ON public.user_profiles;
CREATE POLICY user_profiles_select_own_or_admin
ON public.user_profiles
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
);

DROP POLICY IF EXISTS "Verified students read active matching trips" ON public.trips;
CREATE POLICY "Verified students read active matching trips"
  ON public.trips FOR SELECT
  USING (
    public.current_user_is_verified()
    AND status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed')
  );

DROP POLICY IF EXISTS verification_submissions_select_own_or_admin ON public.verification_submissions;
CREATE POLICY verification_submissions_select_own_or_admin
ON public.verification_submissions
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
);

DROP POLICY IF EXISTS verification_submissions_update_admin ON public.verification_submissions;
CREATE POLICY verification_submissions_update_admin
ON public.verification_submissions
FOR UPDATE
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());

DROP POLICY IF EXISTS trips_insert_verified_creator ON public.trips;
CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND public.current_user_is_verified()
);

DROP POLICY IF EXISTS safety_reports_select_own_or_admin ON public.safety_reports;
CREATE POLICY safety_reports_select_own_or_admin
ON public.safety_reports
FOR SELECT
USING (
    reporter_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
);
