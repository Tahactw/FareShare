-- Google instant activation (Taha, 2026-12-11 10:34 EET):
-- «لو شخص دخل بأميل الجامعة من جوجول مش لازم يحط الid بتاعه لأن خلاص
-- اتأكدنا انه من الجامعة» — signing in with Google using an @hu.edu.eg
-- account proves university membership, so no student-ID photo and no
-- manual activation wait on the Google path. The email/password path is
-- unchanged: student-ID upload + pending_review + manual approval.
-- Driver verification is unchanged (still manual).
--
-- Enforcement is server-side and derives from the auth identity itself
-- (auth.identities provider='google' + confirmed @hu.edu.eg email), never
-- from a client claim: an email/password user who sets
-- student_status='verified' directly via PostgREST gets it reverted by
-- guard_profile_update(), and a self-service profile INSERT can never
-- land verified unless the Google identity backs it.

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
      AND lower(trim(u.email)) LIKE '%@hu.edu.eg'
      AND lower(trim(coalesce(i.email, u.email))) LIKE '%@hu.edu.eg'
  );
$$;

-- Internal helper only: triggers (SECURITY DEFINER, owner-executed) call
-- it; clients must not use it as an account-existence oracle.
REVOKE ALL ON FUNCTION public.auth_user_is_google_university(text)
  FROM PUBLIC, anon, authenticated;

-- Self-service profile creation: Google university users land verified
-- immediately; everyone else lands unverified no matter what the client
-- sent (the email path then flips to pending_review after the ID upload,
-- exactly as before). Direct service/admin inserts (no auth session,
-- e.g. the admin template) are untouched.
CREATE OR REPLACE FUNCTION public.guard_profile_insert_activation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.user_id = public.current_auth_user_id()
     AND NOT public.current_user_is_admin() THEN
    IF public.auth_user_is_google_university(NEW.user_id) THEN
      NEW.student_status := 'verified';
    ELSE
      NEW.student_status := 'unverified';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_insert_activation_guard
  ON public.user_profiles;

CREATE TRIGGER user_profiles_insert_activation_guard
BEFORE INSERT ON public.user_profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_insert_activation();

-- Update guard: same rules as before, plus a Google university user may
-- move their own student_status to 'verified' from a pre-activation state
-- (covers profiles created before this policy, or a Google identity linked
-- later to an existing pending account). 'suspended' is never escapable
-- this way, and email/password users still cannot self-verify.
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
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
  END IF;
  RETURN NEW;
END;
$$;

-- One-time catch-up: existing pre-activation profiles backed by a Google
-- university identity are verified now (the AFTER UPDATE push trigger
-- notifies them «حسابك اتفعّل»). Suspended accounts are left alone.
UPDATE public.user_profiles p
SET student_status = 'verified'
WHERE p.student_status IN ('unverified', 'pending_review', 'rejected')
  AND public.auth_user_is_google_university(p.user_id);
