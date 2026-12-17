-- 2026-12-17 — Remy (remy-work, NEXT QUEUE item; Gemini web2api 502
-- x2 upstream 503, no design/copy change — existing re-upload copy
-- reused verbatim).
--
-- Identity edit while a vehicle_registration submission is pending
-- could verify an unreviewed car: driver uploads the registration
-- document for identity A, then edits make/model/year/color/plate to
-- B (guard_vehicle_write re-pends the car, which was already pending).
-- review_vehicle_registration pins the live identity against the
-- snapshot the admin queue loaded — but a queue loaded AFTER the edit
-- snapshots B, the pin passes B==B, and approval flips B to verified
-- on a document for A; the only guard was the admin visually noticing
-- the doc-vs-fields mismatch. Same class on first INSERT: a pending
-- registration uploaded before any car existed could be approved
-- against whatever identity is inserted afterwards.
--
-- Fix: a non-admin identity establishment/change expires any pending
-- vehicle_registration submission for that driver in the same
-- transaction (pending -> expired is inert in the reconcile trigger,
-- the journey step falls back to "upload", and the one-pending slot
-- frees for a fresh upload matching the new identity). Seats-only
-- increase still re-pends the car but does NOT expire the submission:
-- the registration document does not state passenger seats and the
-- review RPC snapshot pins seats for the admin. Admin edits keep the
-- early return (the admin is the reviewer).
--
-- Lock order: the vehicle UPDATE holds the vehicle row before the
-- BEFORE trigger expires the submission (vehicle -> submission), so
-- review_vehicle_registration is recreated to lock in the same order:
-- read the submission unlocked to find the driver, lock the vehicle,
-- then lock the submission and re-check type/status under lock. The
-- reconcile trigger's vehicle flip then runs with the vehicle lock
-- already held. No vehicle<->submission deadlock cycle remains on the
-- RPC path; a concurrent first-INSERT racing an expect-no-vehicle
-- approval still ends safe (car pending + approved registration
-- requires re-upload, or the submission expires first and the RPC
-- returns already_reviewed).

CREATE OR REPLACE FUNCTION public.guard_vehicle_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;

  NEW.is_default := TRUE;

  IF TG_OP = 'INSERT' THEN
    NEW.verification_status := 'pending';
    -- A registration uploaded before the car existed was never
    -- submitted against this identity; expire it so approval can
    -- only verify the identity the document actually shows.
    UPDATE public.verification_submissions
    SET status = 'expired'
    WHERE user_id = public.current_auth_user_id()
      AND submission_type = 'vehicle_registration'
      AND status = 'pending';
    RETURN NEW;
  END IF;

  IF NEW.max_passenger_seats < OLD.max_passenger_seats
     AND EXISTS (
       SELECT 1
       FROM public.trips t
       WHERE t.vehicle_id = NEW.id
         AND t.creator_id = NEW.driver_id
         AND t.trip_mode = 'driver_carpool'
         AND t.total_seats > NEW.max_passenger_seats
         AND (
           t.status IN ('boarding', 'in_progress')
           OR (
             t.status IN ('matching', 'locked')
             AND t.departure_window_end > now()
           )
         )
     ) THEN
    RAISE EXCEPTION 'seats_below_active_trip' USING ERRCODE = '23514';
  END IF;

  IF NEW.make IS DISTINCT FROM OLD.make
     OR NEW.model IS DISTINCT FROM OLD.model
     OR NEW.model_year IS DISTINCT FROM OLD.model_year
     OR NEW.color IS DISTINCT FROM OLD.color
     OR NEW.plate_number IS DISTINCT FROM OLD.plate_number THEN
    NEW.verification_status := 'pending';
    -- The pending registration document shows the OLD identity;
    -- expire it in the same transaction so it can never approve the
    -- new one. Driver re-uploads against the current identity.
    UPDATE public.verification_submissions
    SET status = 'expired'
    WHERE user_id = public.current_auth_user_id()
      AND submission_type = 'vehicle_registration'
      AND status = 'pending';
  ELSIF NEW.max_passenger_seats > OLD.max_passenger_seats THEN
    NEW.verification_status := 'pending';
  ELSE
    NEW.verification_status := OLD.verification_status;
  END IF;

  RETURN NEW;
END;
$$;

-- Same contract as 20261217021000; only the lock order changes
-- (vehicle -> submission, matching guard_vehicle_write above).
CREATE OR REPLACE FUNCTION public.review_vehicle_registration(
  p_submission_id UUID,
  p_decision TEXT,
  p_rejection_reason TEXT,
  p_expect_no_vehicle BOOLEAN,
  p_expected_make TEXT,
  p_expected_model TEXT,
  p_expected_model_year INT,
  p_expected_color TEXT,
  p_expected_plate_number TEXT,
  p_expected_max_passenger_seats INT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_admin_id TEXT := public.current_auth_user_id()::TEXT;
  v_driver_id TEXT;
  v_submission public.verification_submissions%ROWTYPE;
  v_vehicle public.vehicles%ROWTYPE;
  v_vehicle_found BOOLEAN;
BEGIN
  IF v_admin_id IS NULL OR NOT public.current_user_is_admin() THEN
    RETURN 'not_admin';
  END IF;

  IF p_decision NOT IN ('approved', 'rejected') THEN
    RETURN 'invalid_decision';
  END IF;

  IF p_decision = 'rejected'
     AND length(btrim(coalesce(p_rejection_reason, ''))) = 0 THEN
    RETURN 'invalid_decision';
  END IF;

  PERFORM set_config('lock_timeout', '3s', true);

  -- Unlocked read only to find whose vehicle to lock first; type and
  -- status are re-checked under the submission lock below.
  SELECT user_id
    INTO v_driver_id
  FROM public.verification_submissions
  WHERE id = p_submission_id;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  SELECT *
    INTO v_vehicle
  FROM public.vehicles
  WHERE driver_id = v_driver_id
  FOR UPDATE;
  v_vehicle_found := FOUND;

  SELECT *
    INTO v_submission
  FROM public.verification_submissions
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 'not_found';
  END IF;

  IF v_submission.submission_type <> 'vehicle_registration' THEN
    RETURN 'wrong_type';
  END IF;

  IF v_submission.status <> 'pending' THEN
    RETURN 'already_reviewed';
  END IF;

  IF coalesce(p_expect_no_vehicle, false) THEN
    IF v_vehicle_found THEN
      RETURN 'vehicle_changed';
    END IF;
  ELSE
    IF NOT v_vehicle_found
       OR v_vehicle.make IS DISTINCT FROM p_expected_make
       OR v_vehicle.model IS DISTINCT FROM p_expected_model
       OR v_vehicle.model_year IS DISTINCT FROM p_expected_model_year
       OR v_vehicle.color IS DISTINCT FROM p_expected_color
       OR v_vehicle.plate_number IS DISTINCT FROM p_expected_plate_number
       OR v_vehicle.max_passenger_seats IS DISTINCT FROM p_expected_max_passenger_seats THEN
      RETURN 'vehicle_changed';
    END IF;
  END IF;

  UPDATE public.verification_submissions
  SET status = p_decision,
      reviewed_by = v_admin_id,
      reviewed_at = now(),
      rejection_reason = CASE
        WHEN p_decision = 'rejected' THEN btrim(p_rejection_reason)
        ELSE NULL
      END
  WHERE id = p_submission_id
    AND status = 'pending';

  IF NOT FOUND THEN
    RETURN 'already_reviewed';
  END IF;

  RETURN 'reviewed';
END;
$function$;

REVOKE ALL ON FUNCTION public.review_vehicle_registration(
  UUID, TEXT, TEXT, BOOLEAN, TEXT, TEXT, INT, TEXT, TEXT, INT
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_vehicle_registration(
  UUID, TEXT, TEXT, BOOLEAN, TEXT, TEXT, INT, TEXT, TEXT, INT
) TO authenticated;
