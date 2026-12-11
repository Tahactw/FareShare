-- Google auth (Taha, 2026-12-11): university email ONLY.
-- Google's hd=hu.edu.eg parameter is only an account-picker hint and the
-- app signs out a non-university session in /auth/callback + onboarding.
-- This is the database backstop: a profile can never be created (or moved)
-- onto a non-hu.edu.eg address, even by calling PostgREST directly.
-- Existing profiles are all @hu.edu.eg (verified before applying), and
-- updates that do not touch university_email are unaffected.

CREATE OR REPLACE FUNCTION public.guard_profile_university_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.university_email IS NULL
     OR lower(trim(NEW.university_email)) NOT LIKE '%@hu.edu.eg' THEN
    RAISE EXCEPTION 'university_email_domain_required'
      USING ERRCODE = '23514';
  END IF;
  NEW.university_email := lower(trim(NEW.university_email));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_university_email_guard
  ON public.user_profiles;

CREATE TRIGGER user_profiles_university_email_guard
BEFORE INSERT OR UPDATE OF university_email ON public.user_profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_university_email();
