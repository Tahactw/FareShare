-- Verification pipeline reconciliation (2026-12-15, Remy takeover of the
-- undelivered Dash slice). Root cause found live: the only verified
-- driver's vehicle sat 'pending' forever — registration approved at
-- 08:37, car row created 08:38, and guard_vehicle_write forces every
-- insert to 'pending' (20261212093500, identity-binding), while the
-- admin approval flip only ran in the client at review time. Any
-- approval whose follow-up client flips failed (or that predated the
-- car row) left driver/vehicle/student state permanently stale, with
-- no pending submission left to re-approve.
--
-- Fix: reconcile in the database, atomically with the admin decision.
-- An AFTER UPDATE trigger on verification_submissions flips
-- student_status / driver_status / vehicles.verification_status for
-- the RECORDED decision, mirroring the admin client's rules exactly
-- (rejections only flip pending states, so a verified driver who
-- re-uploads and gets rejected keeps 'verified'). The client flips
-- stay as idempotent belt-and-braces. Plus a one-time heal of rows
-- already stuck in the approved-but-unflipped state.
--
-- Identity safety: approving a registration verifies the car row as it
-- exists at approval time (admin UI refuses when the car changed since
-- queue load); any later identity edit re-pends the car via
-- guard_vehicle_write, so a healed/verified car can never silently
-- become a different car.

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

  IF NEW.status = 'approved' THEN
    IF NEW.submission_type = 'student_id' THEN
      UPDATE public.user_profiles
      SET student_status = 'verified'
      WHERE user_id = NEW.user_id
        AND student_status <> 'verified';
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
        AND driver_status <> 'verified';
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

DROP TRIGGER IF EXISTS verification_submissions_reconcile ON public.verification_submissions;
CREATE TRIGGER verification_submissions_reconcile
AFTER UPDATE OF status ON public.verification_submissions
FOR EACH ROW
EXECUTE FUNCTION public.reconcile_verification_decision();

-- One-time heal of already-stuck rows (approved decision recorded, flip
-- never landed). Each statement is bounded to the exact stuck shape.
UPDATE public.user_profiles p
SET student_status = 'verified'
WHERE p.student_status <> 'verified'
  AND EXISTS (
    SELECT 1 FROM public.verification_submissions s
    WHERE s.user_id = p.user_id
      AND s.submission_type = 'student_id'
      AND s.status = 'approved'
  );

UPDATE public.user_profiles p
SET driver_status = 'verified'
WHERE p.driver_status <> 'verified'
  AND EXISTS (
    SELECT 1 FROM public.verification_submissions s
    WHERE s.user_id = p.user_id
      AND s.submission_type = 'driver_license'
      AND s.status = 'approved'
  )
  AND EXISTS (
    SELECT 1 FROM public.verification_submissions s
    WHERE s.user_id = p.user_id
      AND s.submission_type = 'vehicle_registration'
      AND s.status = 'approved'
  );

-- Vehicle heal is narrower: only a pending car whose driver is already
-- verified AND whose registration was approved. A rejected car stays
-- rejected until a fresh registration approval verifies it.
UPDATE public.vehicles v
SET verification_status = 'verified'
WHERE v.verification_status = 'pending'
  AND EXISTS (
    SELECT 1 FROM public.user_profiles p
    WHERE p.user_id = v.driver_id
      AND p.driver_status = 'verified'
  )
  AND EXISTS (
    SELECT 1 FROM public.verification_submissions s
    WHERE s.user_id = v.driver_id
      AND s.submission_type = 'vehicle_registration'
      AND s.status = 'approved'
  );
