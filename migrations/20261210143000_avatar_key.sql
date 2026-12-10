-- 2026-12-10 ~14:30 EET — Remy — profile photos.
-- Taha: «خلي الناس تعرف تحط صورة بروفايل». avatar_key holds the S3 key
-- (avatars/{userId}/...); the guard trigger does not pin it, so owners can
-- update their own photo. get_trip_members now also returns avatar_key so
-- the sonar trip card + lobby can show real member photos.
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS avatar_key TEXT;

DROP FUNCTION IF EXISTS public.get_trip_members(UUID);
CREATE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (
  user_id TEXT,
  full_name TEXT,
  faculty TEXT,
  role TEXT,
  seats_reserved INT,
  status TEXT,
  avatar_key TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    tp.user_id,
    up.full_name,
    up.faculty,
    tp.role,
    tp.seats_reserved,
    tp.status,
    up.avatar_key
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND public.current_auth_user_id() IS NOT NULL
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;
