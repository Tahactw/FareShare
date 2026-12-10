-- 2026-12-10 ~13:54 EET — Remy — one active trip per person (Taha).
-- «خلي كل شخص يقدر ينشأ رحلة واحده فعاله فقط»
-- A creator may have at most ONE trip in an active status
-- (matching/locked/boarding/in_progress). Enforced in the database so
-- every creation path (group create, driver offer) is covered.
-- Advisory lock per creator serializes concurrent inserts.

CREATE OR REPLACE FUNCTION public.guard_one_active_trip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('one_active_trip:' || NEW.creator_id));

  IF EXISTS (
    SELECT 1
    FROM public.trips t
    WHERE t.creator_id = NEW.creator_id
      AND t.status IN ('matching', 'locked', 'boarding', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'You already have an active trip';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trips_one_active_per_creator ON public.trips;
CREATE TRIGGER trips_one_active_per_creator
  BEFORE INSERT ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_one_active_trip();
