-- 2026-12-10 ~13:35 EET — Remy — trip members RPC.
-- Taha: tapping a trip on the sonar must show the members (with their
-- photos/avatars) before joining. user_profiles SELECT is own-row-or-admin,
-- so embedded profile joins return null for other members and everyone
-- rendered as a generic «راكب». This SECURITY DEFINER RPC returns ONLY the
-- display fields (name, faculty) for a trip's active participants to any
-- signed-in student — no phone/email/status leakage.

CREATE OR REPLACE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (
  user_id TEXT,
  full_name TEXT,
  faculty TEXT,
  role TEXT,
  seats_reserved INT,
  status TEXT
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
    tp.status
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND public.current_auth_user_id() IS NOT NULL
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;
