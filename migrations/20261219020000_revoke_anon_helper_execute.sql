-- Anon helper-function EXECUTE revoke (remy-work 2026-12-19
-- 01:29, follow-up queued by pr-watch 00:25, no open PRs;
-- Gemini skipped per Taha STOP SIGN-IN 22:02, NO copy/design
-- change; Issues untouched).
--
-- Live catalog probe (2026-12-19): anon can still EXECUTE
-- exactly five public functions -- get_shared_trip (the
-- member-created family share link, anon by design) plus the
-- four identity helpers current_auth_user_id,
-- current_user_is_admin, current_user_is_verified and
-- check_trip_participant. The helpers stayed anon-executable
-- while 47 RLS policies were scoped TO PUBLIC, because policy
-- expressions are evaluated as the querying role; migration
-- 20261219010000 re-scoped those policies TO authenticated,
-- and the only remaining anon policies (campuses,
-- campus_meetup_points, trips matching) call no helper.
-- get_shared_trip is SECURITY DEFINER, so its inner helper
-- calls run as the owner and do not need anon EXECUTE.
--
-- Revoke anon EXECUTE on the four helpers. authenticated
-- keeps EXECUTE (its policies call them), PUBLIC was already
-- revoked in 20261218540000, and get_shared_trip stays
-- anon-callable for share links. No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

REVOKE EXECUTE ON FUNCTION public.current_auth_user_id() FROM anon;
REVOKE EXECUTE ON FUNCTION public.current_user_is_admin() FROM anon;
REVOKE EXECUTE ON FUNCTION public.current_user_is_verified() FROM anon;
REVOKE EXECUTE ON FUNCTION public.check_trip_participant(uuid, text, text[]) FROM anon;
