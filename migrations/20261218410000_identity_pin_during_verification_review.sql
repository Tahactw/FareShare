-- Identity pin during verification review (pr-watch 2026-12-18 19:55,
-- NEXT QUEUE from remy-work 19:29; no copy/design change, Issues
-- untouched).
--
-- guard_profile_update pinned gender/campus only once
-- student_status = 'verified'. While a student_id submission is
-- pending, a direct PostgREST profile update could flip
-- gender/campus/full_name AFTER uploading the ID: the admin queue
-- shows full_name/faculty/university_email but never gender or
-- campus, so approval verified the flipped identity -- including
-- entry into female_only/male_only trips on a gender the reviewer
-- never saw. Same class for full_name while a driver_license is
-- pending (a queue loaded after the edit snapshots the new name
-- against a licence showing the old one).
--
-- Fix: pin gender/campus/full_name while a student_id submission
-- is pending, and full_name while a driver_license submission is
-- pending. Pin (not the vehicle-style expire of 20261217150000):
-- no client UI edits these fields (profile edit is faculty+phone,
-- faculty stays editable exactly as today), so pinning has zero
-- UI impact, creates no profile<->submission lock cycle with the
-- admin review path, and cannot strand the user in pending_review
-- with no upload form. The admin reviews exactly the identity
-- that was submitted; after rejection the fields are editable
-- again for a corrected re-upload, after approval the existing
-- verified gender/campus pin continues. Admin edits keep the
-- early return (the admin is the reviewer).
--
-- Function otherwise verbatim from 20261218010000 (live def
-- re-verified before writing). The EXISTS checks run only when an
-- identity field actually changes, so ordinary profile updates
-- (push subscription, avatar, phone) pay nothing.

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
    -- into female_only/male_only trips). The same pin now covers the
    -- review window: while a student_id submission is pending, the
    -- identity under review (gender/campus/full_name) is frozen, and
    -- full_name is frozen while a driver_license is pending, so an
    -- approval can only ever verify the submitted identity.
    IF OLD.student_status = 'verified' THEN
      NEW.gender := OLD.gender;
      NEW.campus_id := OLD.campus_id;
    END IF;
    IF NEW.gender IS DISTINCT FROM OLD.gender
       OR NEW.campus_id IS DISTINCT FROM OLD.campus_id
       OR NEW.full_name IS DISTINCT FROM OLD.full_name THEN
      IF EXISTS (
        SELECT 1
        FROM public.verification_submissions vs
        WHERE vs.user_id = OLD.user_id
          AND vs.submission_type = 'student_id'
          AND vs.status = 'pending'
      ) THEN
        NEW.gender := OLD.gender;
        NEW.campus_id := OLD.campus_id;
        NEW.full_name := OLD.full_name;
      ELSIF NEW.full_name IS DISTINCT FROM OLD.full_name
        AND EXISTS (
          SELECT 1
          FROM public.verification_submissions vs
          WHERE vs.user_id = OLD.user_id
            AND vs.submission_type = 'driver_license'
            AND vs.status = 'pending'
        ) THEN
        NEW.full_name := OLD.full_name;
      END IF;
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
