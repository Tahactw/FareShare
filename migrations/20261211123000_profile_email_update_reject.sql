-- 2026-12-11 credit-burn follow-up: suite 03 "gmail university email is
-- rejected" (21/23 after 20261211120000).
--
-- Root cause: trigger firing order. BEFORE UPDATE triggers fire in
-- alphabetical name order, so user_profiles_guard_update
-- (guard_profile_update) runs BEFORE user_profiles_university_email_guard
-- (guard_profile_university_email, the 23514
-- 'university_email_domain_required' domain check from 20261211090500).
-- The 120000 update guard silently reverted a changed university_email
-- back to OLD when it differed from the account email, so by the time
-- the domain guard ran it saw the old, valid @hu.edu.eg value and let
-- the statement succeed as a no-op. Integrity held (the gmail address
-- was never stored) but the client got success instead of a rejection,
-- and a move to another student's @hu.edu.eg was likewise a silent
-- no-op rather than an error.
--
-- Fix: in guard_profile_update, RAISE instead of silently reverting,
-- mirroring the insert guard's identity binding
-- (20261211120000 section 1):
--   * NULL / non-@hu.edu.eg  -> 23514 'university_email_domain_required'
--     (same error the domain guard raises; it still runs afterwards as
--     a backstop for admin/service writes, which bypass this block)
--   * @hu.edu.eg but not the account email
--                            -> 23514
--                               'university_email_must_match_account_email'
--   * the account email (any case/whitespace) is accepted and stored
--     normalized lower(trim(...)), so same-value onboarding writes and
--     case-only changes keep working.
-- Updates that do not change university_email are untouched, admins
-- keep their early-return bypass (domain guard still applies to them),
-- and no client flow updates university_email today (onboarding only
-- inserts it, equal to the session email), so raising cannot break a
-- legit path. Everything else in the function is byte-identical to
-- 20261211120000 section 2.
--
-- Note on suite 03's other failure ("full claim cannot set rating
-- average"): not a DB hole. guard_profile_insert_activation already
-- forces rating_avg := 5.00 on insert (verified live); the test
-- compared against claimer.profile.rating_avg, which helpers.mjs
-- makeUser() never selects, so it compared 5 === NaN. Fixed in the
-- test by asserting the invariant (=== 5) directly.

CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_auth_email TEXT;
  v_new_email TEXT;
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    IF NOT (
      (NEW.student_status = 'pending_review'
        AND OLD.student_status IN ('unverified', 'pending_review', 'rejected'))
      OR
      (NEW.student_status = 'verified'
        AND OLD.student_status IN ('unverified', 'pending_review', 'rejected')
        AND public.auth_user_is_google_university(NEW.user_id))
    ) THEN
      NEW.student_status := OLD.student_status;
    END IF;
    IF (NEW.driver_status = 'pending_review'
        AND OLD.driver_status IN ('none', 'rejected', 'pending_review')) IS NOT TRUE THEN
      NEW.driver_status := OLD.driver_status;
    END IF;
    NEW.role_flags := OLD.role_flags;
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
    NEW.no_show_count := OLD.no_show_count;
    NEW.restricted_until := OLD.restricted_until;
    NEW.phone_verified := OLD.phone_verified;
    NEW.created_at := OLD.created_at;
    -- Gender/campus drive gender-restricted trips and room placement;
    -- once verified they are admin-correction only (no flip-flopping
    -- into female_only/male_only trips).
    IF OLD.student_status = 'verified' THEN
      NEW.gender := OLD.gender;
      NEW.campus_id := OLD.campus_id;
    END IF;
    IF NEW.avatar_key IS NOT NULL
       AND NEW.avatar_key NOT LIKE 'avatars/' || NEW.user_id || '/%' THEN
      NEW.avatar_key := OLD.avatar_key;
    END IF;
    -- university_email is identity-bound: reject, never silently revert
    -- (a silent revert here masked the domain guard's 23514, because
    -- this trigger fires first alphabetically).
    IF NEW.university_email IS DISTINCT FROM OLD.university_email THEN
      v_new_email := lower(trim(coalesce(NEW.university_email, '')));
      IF v_new_email NOT LIKE '%@hu.edu.eg' THEN
        RAISE EXCEPTION 'university_email_domain_required'
          USING ERRCODE = '23514';
      END IF;
      SELECT lower(trim(u.email)) INTO v_auth_email
      FROM auth.users u WHERE u.id::text = NEW.user_id;
      -- Fail closed: no account email on record (phone/anon auth, not
      -- used today) means no self-service email change at all, rather
      -- than accepting any @hu.edu.eg address.
      IF v_auth_email IS NULL OR v_new_email <> v_auth_email THEN
        RAISE EXCEPTION 'university_email_must_match_account_email'
          USING ERRCODE = '23514';
      END IF;
      NEW.university_email := v_new_email;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
