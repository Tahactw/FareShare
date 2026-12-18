-- Grant-surface alignment (remy-work 2026-12-19 00:29, fresh audit
-- hunt, no open PRs; Gemini skipped per Taha STOP SIGN-IN 22:02,
-- NO copy/design change; Issues untouched).
--
-- Live catalog probe (2026-12-19), following the 23:55 anon revoke
-- (20261218530000):
--
-- 1. Root cause still open: default privileges for role postgres
--    in schema public grant SELECT/INSERT/UPDATE/DELETE/MAINTAIN
--    on every NEW table to anon AND authenticated, and
--    SELECT/UPDATE/USAGE on every new sequence. The 2026-12-11
--    security audit only trimmed TRUNCATE/REFERENCES/TRIGGER on
--    tables and EXECUTE on functions. Every future table starts
--    life anon-writable at the privilege layer and relies on RLS
--    alone until someone remembers a revoke migration -- exactly
--    the cleanup 20261218530000 had to do for 12 tables.
--
-- 2. Two authenticated grants have no matching RLS policy and no
--    client path: DELETE on driver_subscriptions (policies are
--    INSERT/SELECT/UPDATE; src/ never deletes a subscription --
--    cancellation is a status update) and UPDATE on user_blocks
--    (policies are DELETE/INSERT/SELECT; src/ only selects,
--    inserts and deletes blocks). RLS already denies both; the
--    grants are pure blast radius if a permissive policy slips.
--
-- 3. creation_rate_log_id_seq is USAGE-granted to anon and
--    authenticated; the table itself is fully private (no
--    policies, no grants) and only definer code writes it.
--
-- Fix: revoke the two excess authenticated grants and the
-- sequence grants, and stop the default-privilege auto-grants
-- on tables/sequences for anon and authenticated. Existing
-- table grants are untouched (public reads on campuses,
-- campus_meetup_points and column-scoped trips stay). Future
-- tables/sequences now need an explicit GRANT in their
-- migration, like every RPC already does. service_role
-- defaults are unchanged. No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

REVOKE DELETE ON TABLE public.driver_subscriptions FROM authenticated;
REVOKE UPDATE ON TABLE public.user_blocks FROM authenticated;
REVOKE ALL ON SEQUENCE public.creation_rate_log_id_seq
  FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;
