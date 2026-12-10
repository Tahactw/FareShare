-- 2026-12-10 ~07:30 EET — Dash — PR item "/home hides trips from blocked users"
-- RLS hides the reverse direction from the client, so a SECURITY DEFINER function
-- is needed. It returns ONLY user ids (no names, no user_blocks rows) for both
-- directions, mirroring the find_matching_trips exclusion. The client filters the
-- /home list by creator_id against this set.
CREATE OR REPLACE FUNCTION public.list_blocked_user_ids()
RETURNS TABLE (
  user_id text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT b.blocked_id
  FROM public.user_blocks b
  WHERE b.blocker_id = public.current_auth_user_id()
  UNION
  SELECT b.blocker_id
  FROM public.user_blocks b
  WHERE b.blocked_id = public.current_auth_user_id();
$$;

GRANT EXECUTE ON FUNCTION public.list_blocked_user_ids() TO authenticated;