-- University-email domain check: exact match instead of LIKE (#948).
--
-- Verification note (Agent 2, 2026-12-18): the issue's headline claim --
-- that `x@hu-edu.eg` passes `LIKE '%@hu.edu.eg'` because `_` is a LIKE
-- wildcard -- does NOT reproduce against the code on main. The pattern
-- contains no `_` at all; the dots in `hu.edu.eg` are literal characters
-- in LIKE, so lookalike domains (`hu-edu.eg`, `huXedu.eg`), subdomains
-- (`sub.hu.edu.eg`) and suffix attacks (`hu.edu.eg.evil.com`) are
-- already rejected by every site below. There is no regex (`~`) variant
-- of the domain check anywhere in migrations/ or src/ either.
--
-- What the leading `%` in the LIKE pattern DOES still allow, and what
-- this migration closes:
--   * multiple `@`        -- `a@b@hu.edu.eg` passes `%@hu.edu.eg`
--   * empty local part    -- `@hu.edu.eg` passes
--   * whitespace inside   -- `a b@hu.edu.eg` passes (trim only strips
--                            the ends)
-- Those cannot occur in a real Google auth email, and profile insert /
-- update additionally bind university_email to the auth account email,
-- so this is defense-in-depth, not a live activation bypass. It also
-- removes the LIKE pattern entirely so a future edit cannot silently
-- reintroduce a wildcard (e.g. writing the domain with `_`).
--
-- Fix: one exact predicate, public.is_university_email(text) -- exactly
-- one `@`, non-empty local part with no whitespace, domain literally
-- `hu.edu.eg` (case-insensitive, surrounding whitespace trimmed, same
-- normalization the guards already applied). All three live functions
-- that checked the domain with LIKE are recreated verbatim from their
-- latest definitions with only the predicate swapped:
--   * auth_user_is_google_university  (20261211113000)
--   * guard_profile_university_email  (20261211090500)
--   * guard_profile_update            (20261211123000)
-- Error messages / SQLSTATEs are unchanged, so clients see exactly the
-- same behavior for real university addresses and the same quiet
-- rejection for everything else.
--
-- Retroactive audit: the DO block at the end only RAISEs a NOTICE with
-- the COUNT of verified profiles whose stored university_email is not
-- an exact university address. It changes no status and exposes no
-- email. If the count is non-zero when the leader applies this, report
-- it before any status change (per #948).

CREATE OR REPLACE FUNCTION public.is_university_email(p_email TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT COALESCE(
    lower(trim(p_email)) ~ '^[^@[:space:]]+@hu\.edu\.eg$',
    FALSE);
$$;
-- Pure predicate over its argument (no table access, no oracle), but
-- follow the push_endpoint_allowed precedent: clients that run the
-- invoker domain-guard trigger need EXECUTE; anon does not.
REVOKE ALL ON FUNCTION public.is_university_email(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_university_email(TEXT) TO authenticated;

-- Instant-activation identity check (verbatim from 20261211113000,
-- predicate swapped).
CREATE OR REPLACE FUNCTION public.auth_user_is_google_university(p_user_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN auth.identities i
      ON i.user_id = u.id
     AND i.provider = 'google'
    WHERE u.id::text = p_user_id
      AND u.email_confirmed_at IS NOT NULL
      AND public.is_university_email(u.email)
      AND public.is_university_email(coalesce(i.email, u.email))
  );
$$;

REVOKE ALL ON FUNCTION public.auth_user_is_google_university(text)
  FROM PUBLIC, anon, authenticated;

-- Profile domain guard (verbatim from 20261211090500, predicate swapped).
CREATE OR REPLACE FUNCTION public.guard_profile_university_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_university_email(NEW.university_email) THEN
    RAISE EXCEPTION 'university_email_domain_required'
      USING ERRCODE = '23514';
  END IF;
  NEW.university_email := lower(trim(NEW.university_email));
  RETURN NEW;
END;
$$;

-- Profile update guard (verbatim from 20261211123000, predicate swapped).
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
      IF NOT public.is_university_email(v_new_email) THEN
        RAISE EXCEPTION 'university_email_domain_required'
          USING ERRCODE = '23514';
      END IF;
      -- Fail closed: no account email on record (phone/anon auth, not
      -- used today) means no self-service email change at all, rather
      -- than accepting any @hu.edu.eg address.
      SELECT lower(trim(u.email)) INTO v_auth_email
      FROM auth.users u WHERE u.id::text = NEW.user_id;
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

-- Retroactive audit (count only, no emails, no status change).
DO $$
DECLARE
  v_count BIGINT;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.user_profiles
  WHERE student_status = 'verified'
    AND NOT public.is_university_email(university_email);
  RAISE NOTICE 'verified profiles with non-exact university_email: %', v_count;
END $$;
