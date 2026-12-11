-- FareShare / Supabase migration — 2026-12-11
--
-- Found by the credit-burn test batch and live-probed with a throwaway password
-- signup: inserting role_flags = ['student', 'admin'] preserved 'admin', after
-- which current_user_is_admin() returned true and allowed reading/updating any
-- profile and self-verification. Inserting driver_status = 'verified' also stuck.
-- The existing Google INSERT guard only controls student_status; the existing
-- guard_profile_update correctly protects non-admin self-service UPDATEs.
--
-- Applying this migration adds an independent BEFORE INSERT guard that removes
-- privilege-bearing values from self-service profile inserts. Trusted service/SQL
-- contexts and already-established admins remain able to provision profiles
-- without sanitization. The Google guard and guard_profile_update are not replaced,
-- and this INSERT guard deliberately leaves student_status to the Google guard.
-- A narrowly scoped, one-time cleanup removes only burntest-* probe residue.
--
-- Rollback for the ongoing guard:
--   DROP TRIGGER IF EXISTS user_profiles_zz_insert_privileges_guard
--     ON public.user_profiles;
--   DROP FUNCTION IF EXISTS public.guard_profile_insert_privileges();
-- Rollback does not reconstruct values already sanitized or undone by the cleanup.

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_profile_insert_privileges()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- A NULL auth uid denotes a trusted service-role, SQL-editor, or migration
  -- context. An existing admin may also provision rows without sanitization.
  --
  -- For a brand-new self-service signup there is no profile row yet, so
  -- current_user_is_admin() is false even when NEW.role_flags claims 'admin'.
  -- Thus the claimed flags cannot be used to take this bypass.
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;

  -- Fail closed for every other INSERT. Driver applications subsequently use
  -- the protected UPDATE path to request driver_status = 'pending_review'.
  NEW.role_flags      := ARRAY['student']::text[];
  NEW.driver_status   := 'none';
  NEW.rating_avg      := 5.00;
  NEW.rating_count    := 0;
  NEW.no_show_count   := 0;
  NEW.restricted_until := NULL;
  NEW.phone_verified  := FALSE;

  -- Intentionally do not modify student_status: the earlier Google INSERT guard
  -- owns its verified/unverified/pending_review behavior. Identity, academic,
  -- contact, avatar, payment, and other profile fields are likewise untouched.
  RETURN NEW;
END;
$$;

-- Trigger functions are invoked by trigger machinery, not by direct client calls,
-- so default PUBLIC execution and explicit role execution grants are unnecessary.
-- These revokes reduce callable surface without disabling trigger execution.
REVOKE EXECUTE ON FUNCTION public.guard_profile_insert_privileges() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.guard_profile_insert_privileges() FROM anon;
REVOKE EXECUTE ON FUNCTION public.guard_profile_insert_privileges() FROM authenticated;

DROP TRIGGER IF EXISTS user_profiles_zz_insert_privileges_guard
  ON public.user_profiles;

-- PostgreSQL fires same-event row triggers in alphabetical name order. The zz
-- name places this after the existing Google guard where possible, allowing that
-- guard to set student_status first; this function never overwrites that column.
CREATE TRIGGER user_profiles_zz_insert_privileges_guard
BEFORE INSERT ON public.user_profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_insert_privileges();

-- One-time test-residue cleanup, run in this migration's trusted context.
-- The real admin email is unknown, so do not attempt a global admin demotion.
-- Only synthetic burntest-* addresses are affected: remove every 'admin' flag,
-- preserve any remaining flags, and reset both verification workflows. Real
-- users, including any non-burntest administrator, are untouched.
UPDATE public.user_profiles
SET
  role_flags = array_remove(role_flags, 'admin'),
  driver_status = 'none',
  student_status = 'unverified'
WHERE university_email LIKE 'burntest-%';

COMMIT;
