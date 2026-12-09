-- Authenticated-QA fix #2 (2026-12-09): the admin verification flow was
-- silently broken. The admin page approves a submission (that table has an
-- admin policy) and then updates the student's user_profiles.student_status
-- — but user_profiles only had an update-own policy, so the admin's update
-- matched zero rows under RLS and reported success anyway. The student
-- stayed 'unverified' forever and reserve_trip_seat rejected them with
-- "Account not verified". Give admins a real update path.

CREATE POLICY user_profiles_update_admin
ON public.user_profiles
FOR UPDATE
TO authenticated
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());
