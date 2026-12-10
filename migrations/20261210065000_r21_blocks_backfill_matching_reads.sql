-- Round 21 (2026-12-10): three live-proven / backlog items.
--
-- 1. list_my_blocks() (backlog #2 gap, open since R14): the profile
--    «المستخدمون المحظورون» list resolved names only through the
--    trip_participants embedded join, so a blocked driver_carpool creator
--    with no surviving shared trip showed as «مستخدم محظور» with no name.
--    A SECURITY DEFINER function keyed on the caller's own blocks is the
--    safe fix: it returns ONLY the caller's rows (blocker_id =
--    current_auth_user_id()) and only display columns (blocked_id,
--    full_name, created_at) — no cross-user data beyond a name the caller
--    already blocked. current_auth_user_id() reads the session/JWT, which
--    SECURITY DEFINER does not change; only the executed privileges change.
--
-- 2. university_email backfill (backlog #3): 2 of 5 profiles have NULL
--    university_email (both throwaway review accounts). Fill from the
--    Better Auth user row. ILIKE (case-insensitive) per the R21 Gemini
--    review, and a NOT EXISTS guard so a pre-existing identical email can
--    never raise a UNIQUE violation and fail the migration.
--
-- 3. trips_select_authenticated_matching (P1, live-proven in R21): an
--    authenticated-but-unverified student saw ZERO matching trips on /home
--    (direct SELECT), while a signed-out guest saw them — the anon policy
--    allows status='matching' but the only authenticated policy required
--    student_status='verified'. Signed-in pending students therefore saw a
--    worse home page than guests. This policy restores parity: authenticated
--    users may read status='matching' trips, exactly what anon already
--    sees — no new exposure. Booking stays gated: reserve_trip_seat still
--    raises 'Account not verified', and trip inserts still require a
--    verified profile (trips_insert_verified_creator).
CREATE OR REPLACE FUNCTION public.list_my_blocks()
RETURNS TABLE (
  blocked_id text,
  full_name text,
  created_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    b.blocked_id,
    up.full_name,
    b.created_at
  FROM public.user_blocks b
  LEFT JOIN public.user_profiles up ON up.user_id = b.blocked_id
  WHERE b.blocker_id = public.current_auth_user_id()
  ORDER BY b.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.list_my_blocks() TO authenticated;

UPDATE public.user_profiles p
SET university_email = lower(u.email)
FROM auth."user" u
WHERE p.user_id = u.id
  AND p.university_email IS NULL
  AND u.email ILIKE '%@hu.edu.eg'
  AND NOT EXISTS (
    SELECT 1
    FROM public.user_profiles p2
    WHERE p2.university_email IS NOT NULL
      AND lower(p2.university_email) = lower(u.email)
  );

DROP POLICY IF EXISTS trips_select_authenticated_matching ON public.trips;
CREATE POLICY trips_select_authenticated_matching
ON public.trips
FOR SELECT
TO authenticated
USING (status = 'matching');
