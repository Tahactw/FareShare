-- Safety triage + concurrent dual-document approval lock (2026-12-17,
-- Taha «الموقع لسة فيه اخطاء كثير»). Gemini 3.1 Pro decided placement/
-- copy and confirmed the race TRUE.
--
-- 1) Safety reports had no admin triage path: admins could SELECT all
--    rows (RLS) but no UI listed them and no UPDATE policy existed, so
--    status could never move and data_request (حذف/تصدير البيانات) was
--    never actioned in-app despite /safety promising manual review.
--    Add review bookkeeping columns, an admin-only UPDATE policy, and
--    a guard trigger: only status/resolution_note/reviewed_* may
--    change, transitions are open->investigating/resolved/dismissed,
--    investigating->resolved/dismissed, resolved/dismissed->
--    investigating (reopen). Resolving a data_request requires a
--    resolution note recording what was done manually outside the app
--    (no in-app deletion/export is promised or performed).
--
-- 2) Concurrent dual-document approval: reconcile trigger checks
--    EXISTS(approved license) AND EXISTS(approved registration). Two
--    parallel approvals (READ COMMITTED) each miss the other's
--    uncommitted approval, so both commit with driver_status never
--    flipped. Serialize per user with an advisory xact lock taken
--    before any read; the second transaction then sees the first
--    committed. Lock order: review_vehicle_registration locks the
--    vehicle row first, then updates the submission (trigger takes
--    the advisory lock); the license path takes only the advisory
--    lock and never the vehicle row before it, so no cycle.

ALTER TABLE public.safety_reports
  ADD COLUMN IF NOT EXISTS resolution_note TEXT,
  ADD COLUMN IF NOT EXISTS reviewed_by TEXT REFERENCES public.user_profiles(user_id),
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

DROP POLICY IF EXISTS safety_reports_update_admin ON public.safety_reports;
CREATE POLICY safety_reports_update_admin
ON public.safety_reports
FOR UPDATE
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());

CREATE OR REPLACE FUNCTION public.guard_safety_report_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;
  IF NOT public.current_user_is_admin() THEN
    RAISE EXCEPTION 'safety_report_admin_only';
  END IF;
  -- Report content is immutable; triage touches status/note/review only.
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.trip_id IS DISTINCT FROM OLD.trip_id
     OR NEW.reporter_id IS DISTINCT FROM OLD.reporter_id
     OR NEW.reported_user_id IS DISTINCT FROM OLD.reported_user_id
     OR NEW.category IS DISTINCT FROM OLD.category
     OR NEW.severity IS DISTINCT FROM OLD.severity
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'safety_report_immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'open' AND NEW.status IN ('investigating', 'resolved', 'dismissed'))
    OR (OLD.status = 'investigating' AND NEW.status IN ('resolved', 'dismissed'))
    OR (OLD.status IN ('resolved', 'dismissed') AND NEW.status = 'investigating')
  ) THEN
    RAISE EXCEPTION 'safety_report_bad_transition';
  END IF;
  IF NEW.category = 'data_request' AND NEW.status = 'resolved'
     AND coalesce(btrim(NEW.resolution_note), '') = '' THEN
    RAISE EXCEPTION 'data_request_note_required';
  END IF;
  IF NEW.resolution_note IS NOT NULL
     AND char_length(NEW.resolution_note) > 1000 THEN
    RAISE EXCEPTION 'safety_report_note_too_long';
  END IF;
  -- Server-stamp the reviewer; client values are not trusted.
  NEW.reviewed_by := public.current_auth_user_id();
  NEW.reviewed_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS safety_reports_guard_update ON public.safety_reports;
CREATE TRIGGER safety_reports_guard_update
BEFORE UPDATE ON public.safety_reports
FOR EACH ROW EXECUTE FUNCTION public.guard_safety_report_update();

-- Reconcile trigger: same body as 20261217120000 plus the per-user
-- advisory lock before any read.
CREATE OR REPLACE FUNCTION public.reconcile_verification_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Only real decisions reconcile; pending/expired writes are inert.
  IF NEW.status NOT IN ('approved', 'rejected')
     OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  -- Serialize decisions for one user: concurrent license+registration
  -- approvals must not each miss the other's uncommitted approval in
  -- the EXISTS checks below (READ COMMITTED).
  PERFORM pg_advisory_xact_lock(hashtextextended('verify:' || NEW.user_id, 0));

  IF NEW.status = 'approved' THEN
    IF NEW.submission_type = 'student_id' THEN
      UPDATE public.user_profiles
      SET student_status = 'verified'
      WHERE user_id = NEW.user_id
        AND student_status IN ('unverified', 'pending_review', 'rejected'); -- never lift suspended
    ELSIF NEW.submission_type = 'vehicle_registration' THEN
      UPDATE public.vehicles
      SET verification_status = 'verified'
      WHERE driver_id = NEW.user_id
        AND verification_status <> 'verified';
    END IF;

    -- Both driver documents approved -> driver verified, whichever
    -- document was approved second.
    IF NEW.submission_type IN ('driver_license', 'vehicle_registration')
       AND EXISTS (
         SELECT 1 FROM public.verification_submissions
         WHERE user_id = NEW.user_id
           AND submission_type = 'driver_license'
           AND status = 'approved'
       )
       AND EXISTS (
         SELECT 1 FROM public.verification_submissions
         WHERE user_id = NEW.user_id
           AND submission_type = 'vehicle_registration'
           AND status = 'approved'
       ) THEN
      UPDATE public.user_profiles
      SET driver_status = 'verified'
      WHERE user_id = NEW.user_id
        AND driver_status IN ('none', 'pending_review', 'rejected'); -- never lift suspended
    END IF;
  ELSE -- rejected
    IF NEW.submission_type = 'student_id' THEN
      UPDATE public.user_profiles
      SET student_status = 'rejected'
      WHERE user_id = NEW.user_id
        AND student_status = 'pending_review';
    END IF;

    IF NEW.submission_type IN ('driver_license', 'vehicle_registration') THEN
      UPDATE public.user_profiles
      SET driver_status = 'rejected'
      WHERE user_id = NEW.user_id
        AND driver_status = 'pending_review';
    END IF;

    IF NEW.submission_type = 'vehicle_registration' THEN
      UPDATE public.vehicles
      SET verification_status = 'rejected'
      WHERE driver_id = NEW.user_id
        AND verification_status = 'pending';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.reconcile_verification_decision() FROM PUBLIC, anon, authenticated;
