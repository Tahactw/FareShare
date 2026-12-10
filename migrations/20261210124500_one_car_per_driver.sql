-- Taha's rule (2026-12-10): «مفيش عربياتي هي عربية واحده» — one car per
-- driver, everywhere. This migration enforces it in the database and
-- closes two holes found while auditing the vehicle flow:
--   1. Nothing in the app ever set vehicles.verification_status to
--      'verified' (admin approval only flipped driver_status), so a real
--      driver's car stayed 'pending' forever and the driver-offer flow
--      (which requires a verified vehicle) could never be used.
--   2. vehicles had no column guard: a driver could INSERT or UPDATE
--      their own car straight to verification_status='verified'.
-- Now: one row per driver (unique index), the guard forces new cars to
-- 'pending' (or 'verified' when the registration document was already
-- approved, so upload order doesn't matter), identity edits send a
-- verified car back to 'pending' for re-review, and only an admin (or
-- SQL, where current_auth_user_id() is NULL) can set the status.
-- is_default stays as a column (always TRUE now) to avoid breaking any
-- in-flight client that still selects it.

-- 1) Dedupe existing multi-car drivers: keep the default-then-newest
--    car, repoint its trips so history survives, delete the rest.
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY driver_id
      ORDER BY is_default DESC, created_at DESC
    ) AS rn,
    FIRST_VALUE(id) OVER (
      PARTITION BY driver_id
      ORDER BY is_default DESC, created_at DESC
    ) AS keep_id
  FROM public.vehicles
)
UPDATE public.trips t
SET vehicle_id = r.keep_id
FROM ranked r
WHERE t.vehicle_id = r.id AND r.rn > 1;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY driver_id
      ORDER BY is_default DESC, created_at DESC
    ) AS rn
  FROM public.vehicles
)
DELETE FROM public.vehicles v
USING ranked r
WHERE v.id = r.id AND r.rn > 1;

-- 2) One car per driver, enforced.
CREATE UNIQUE INDEX vehicles_one_per_driver
  ON public.vehicles (driver_id);

-- 3) Backfill: cars whose registration document is already approved are
--    verified (they were stuck at 'pending' by hole #1 above).
UPDATE public.vehicles v
SET verification_status = 'verified'
WHERE v.verification_status = 'pending'
  AND EXISTS (
    SELECT 1
    FROM public.verification_submissions s
    WHERE s.user_id = v.driver_id
      AND s.submission_type = 'vehicle_registration'
      AND s.status = 'approved'
  );

-- 4) Column guard for vehicle writes.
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
    IF EXISTS (
      SELECT 1
      FROM public.verification_submissions s
      WHERE s.user_id = NEW.driver_id
        AND s.submission_type = 'vehicle_registration'
        AND s.status = 'approved'
    ) THEN
      NEW.verification_status := 'verified';
    ELSE
      NEW.verification_status := 'pending';
    END IF;
  ELSE
    -- Editing the car's identity after verification sends it back for
    -- re-review (driver re-uploads the registration, admin approves).
    -- Any other status change attempt by the owner is reverted.
    IF NEW.make IS DISTINCT FROM OLD.make
       OR NEW.model IS DISTINCT FROM OLD.model
       OR NEW.model_year IS DISTINCT FROM OLD.model_year
       OR NEW.color IS DISTINCT FROM OLD.color
       OR NEW.plate_number IS DISTINCT FROM OLD.plate_number THEN
      NEW.verification_status := 'pending';
    ELSE
      NEW.verification_status := OLD.verification_status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER vehicles_guard_write
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_vehicle_write();

GRANT EXECUTE ON FUNCTION public.guard_vehicle_write()
  TO authenticated, service_role;

-- 5) Admin can see and verify the car while reviewing documents (the
--    own-row policies alone blocked the admin approve hook).
CREATE POLICY vehicles_select_admin
ON public.vehicles
FOR SELECT
USING (public.current_user_is_admin());

CREATE POLICY vehicles_update_admin
ON public.vehicles
FOR UPDATE
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());
