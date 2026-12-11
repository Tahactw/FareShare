-- 2026-12-11 ~09:10 EET — Dash — earnings payer names (PR #147 follow-up to PR #146).
-- /driver/earnings embeds user_profiles!settlements_payer_id_fkey(full_name),
-- but user_profiles_select_own_or_admin lets a non-admin driver read only his
-- own row, so the embed returns null for every other payer and the page falls
-- back to «مستخدم FareShare» for all of them (same class PR #146 proved for
-- the summary on PostgREST; the Round 14 "proven" claim was Amplify Data API).
-- A per-trip get_trip_members fan-out is rejected (N calls, and a payer who
-- left/cancelled is excluded by its status filter), so this dedicated no-arg
-- caller-scoped RPC returns DISTINCT (payer_id, full_name) for the caller's
-- own settlements only. Client merges it fail-soft over the embed.
-- Remy applies this migration to live Supabase at merge (PR #144 precedent).
CREATE OR REPLACE FUNCTION public.list_my_payer_names()
RETURNS TABLE (
  payer_id TEXT,
  full_name TEXT
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT DISTINCT
    s.payer_id,
    up.full_name
  FROM public.settlements s
  JOIN public.user_profiles up ON up.user_id = s.payer_id
  WHERE s.payee_id = public.current_auth_user_id()
    AND public.current_auth_user_id() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.list_my_payer_names() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_payer_names() TO authenticated;
