-- 2026-12-17 — Remy (pr-watch69, remy-work NEXT QUEUE; Gemini 3.1 Pro
-- Q1 TRUE, GO-WITH-EDITS) — vehicle-registration approval must verify
-- the car identity the admin actually matched to the document.
--
-- The admin client re-read the vehicles row, compared it to the queued
-- snapshot, then updated verification_submissions in a SECOND request.
-- A driver identity edit landing between the re-read and the decision
-- (guard_vehicle_write re-pends the car) was then flipped back to
-- 'verified' by the reconcile trigger — approving a car identity the
-- admin never saw. The same window existed after the decision: an edit
-- before the client's unpinned belt-and-braces flip re-pended the car,
-- and the flip (WHERE driver_id only) re-verified the new identity.
-- Vehicles has no updated_at, so identity fields themselves are pinned.
--
-- Fix: one SECURITY DEFINER RPC records the decision atomically with
-- the identity check. It locks the submission, then the vehicle row
-- (FOR UPDATE), refuses with 'vehicle_changed' (no decision recorded)
-- unless the live car still matches the queued snapshot exactly — or,
-- when the queue showed no car, unless still no car exists (approving
-- a registration before the car is added stays allowed, as before).
-- The reconcile trigger flips vehicle/driver in the same transaction
-- while the vehicle lock is held; a concurrent driver edit blocks
-- until commit and then guard_vehicle_write re-pends the edited car.
-- Rejection goes through the same pin so a changed car is never
-- bounced for a document the admin matched to its previous identity.
-- Lock order is submission -> vehicle; no vehicles trigger touches
-- verification_submissions (guard + server-ts only), and a driver edit
-- locks the vehicle alone, so no deadlock cycle exists — lock_timeout
-- just turns a long wait into a retryable error.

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

  SELECT *
    INTO v_vehicle
  FROM public.vehicles
  WHERE driver_id = v_submission.user_id
  FOR UPDATE;
  v_vehicle_found := FOUND;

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
