-- Profile legacy push_subscription pin + avatar/push size caps
-- (pr-watch 2026-12-18 20:55, fresh audit hunt, no open PRs; Gemini
-- via Notebook per Taha override, NO copy/design change; Issues
-- untouched).
--
-- user_profiles.push_subscription is the pre-20261211101500 legacy
-- column: subscriptions live in public.push_subscriptions
-- (src/lib/push.ts) and nothing in src/ reads or writes the profile
-- column. guard_profile_insert_activation pins it NULL on insert,
-- but guard_profile_update never pinned it and no size constraint
-- exists (the 20261211213500/223500 caps cover every other
-- user-writable profile text/JSON field) -- a direct PostgREST
-- profile PATCH could store an unbounded JSONB blob in the row
-- (storage abuse on the free tier, and every own-profile read then
-- drags it back). Live probe before writing: 4 profiles, 0 non-null
-- push_subscription, guard def carries no push pin.
-- Same class: avatar_key has a prefix check but no length cap,
-- unlike every other object key (512).
--
-- Fix: pin push_subscription to OLD for self updates (function
-- otherwise verbatim from 20261218410000; admin early return kept),
-- plus CHECK caps matching precedents: avatar_key <= 512 chars,
-- push_subscription <= 8192 octets (extracted_metadata precedent).
-- Live max avatar_key length is 78, so neither cap can fail on
-- existing rows. No client flow writes either beyond the avatar
-- upload key (avatars/<uid>/<short name>), so nothing breaks.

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
    -- Legacy push_subscription JSONB (see header): pinned on update
    -- exactly as insert pins it NULL.
    NEW.push_subscription := OLD.push_subscription;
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

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_avatar_key_len;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_avatar_key_len
  CHECK (avatar_key IS NULL OR char_length(avatar_key) <= 512);

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_push_subscription_size;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_push_subscription_size
  CHECK (push_subscription IS NULL
         OR octet_length(push_subscription::text) <= 8192);
