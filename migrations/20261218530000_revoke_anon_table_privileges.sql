-- Revoke anon table privileges on private tables (pr-watch
-- 2026-12-18 23:55, fresh audit hunt, no open PRs; Gemini skipped
-- per Taha STOP SIGN-IN 22:02, NO copy/design change; Issues
-- untouched).
--
-- Live catalog probe (2026-12-18): the init migration granted
-- SELECT/INSERT/UPDATE/DELETE to anon AND authenticated alike on
-- every core table, and later hardening only trimmed a few
-- (trips SELECT/UPDATE column-scoped, safety_reports UPDATE
-- revoked). Anon still holds table privileges on 12 private
-- tables (commute_intents, notifications, push_subscriptions,
-- safety_reports, settlements, trip_messages, trip_participants,
-- trip_ratings, user_blocks, user_profiles, vehicles,
-- verification_submissions) plus INSERT/DELETE on trips.
--
-- No anon path needs them: the only anon RLS policies are SELECT
-- on campuses, campus_meetup_points and trips (public reads);
-- every policy on the 12 tables is bound to current_auth_user_id()
-- / auth.uid() / admin, so anon already reads zero rows and every
-- write is denied by RLS. The privileges are pure blast radius:
-- one future permissive policy or RLS slip would expose private
-- rows (profiles, documents, settlements, push endpoints) to
-- unauthenticated callers instead of failing on permission denied.
--
-- Fix: revoke all anon privileges on the 12 private tables and
-- the anon INSERT/DELETE left on trips. Public reads stay:
-- campuses + campus_meetup_points SELECT and the column-scoped
-- trips SELECT are untouched. Authenticated/service_role grants
-- unchanged. No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

REVOKE ALL ON TABLE
  public.commute_intents,
  public.notifications,
  public.push_subscriptions,
  public.safety_reports,
  public.settlements,
  public.trip_messages,
  public.trip_participants,
  public.trip_ratings,
  public.user_blocks,
  public.user_profiles,
  public.vehicles,
  public.verification_submissions
  FROM anon;

REVOKE INSERT, DELETE ON TABLE public.trips FROM anon;
