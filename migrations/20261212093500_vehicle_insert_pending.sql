-- FareShare vehicle verification guard.
--
-- The previous INSERT behavior trusted any approved vehicle_registration submission
-- for the driver. That allowed an approval-before-car flow, or a delete+reinsert
-- flow, to create a verified vehicle row that an admin had never matched to the
-- approved document. Self-service inserts therefore always start as pending; admin
-- approval must verify the existing vehicle row.
--
-- This is preventive hardening, not a response to observed abuse. At the time of
-- writing, live data contained 1 vehicle (unverified), 1 approved registration, and
-- 1 verified driver. Drivers whose registration was approved before their car was
-- created can create the pending car and use the registration re-upload path, allowing
-- an admin to match the document to that existing row and approve it.
--
-- Identity changes require fresh review. Increasing max_passenger_seats also requires
-- review because it expands the vehicle's approved passenger-carrying capacity and
-- could otherwise exceed what the registration supports. Reducing seats does not
-- expand that capacity, so it preserves the current verification status.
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
    RETURN NEW;
  END IF;

  IF NEW.make IS DISTINCT FROM OLD.make
     OR NEW.model IS DISTINCT FROM OLD.model
     OR NEW.model_year IS DISTINCT FROM OLD.model_year
     OR NEW.color IS DISTINCT FROM OLD.color
     OR NEW.plate_number IS DISTINCT FROM OLD.plate_number
     OR NEW.max_passenger_seats > OLD.max_passenger_seats THEN
    NEW.verification_status := 'pending';
  ELSE
    NEW.verification_status := OLD.verification_status;
  END IF;

  RETURN NEW;
END;
$$;