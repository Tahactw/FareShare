-- Role enforcement for driver-only actions (Gemini modification prompt, 2026-12-09).
-- 1) Creating a trip requires a VERIFIED DRIVER, not just a verified student.
DROP POLICY IF EXISTS trips_insert_verified_creator ON public.trips;
CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND public.current_user_is_verified()
    AND EXISTS (
        SELECT 1
        FROM public.user_profiles AS up
        WHERE up.user_id = public.current_auth_user_id()
          AND up.driver_status = 'verified'
    )
);

-- 2) Commute intents: driver modes are silently clamped to rider_split for
--    anyone who is not a verified driver (mirrors the column-guard style).
CREATE OR REPLACE FUNCTION public.clamp_intent_mode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.mode_preference IN ('driver_carpool', 'either') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.user_profiles AS up
            WHERE up.user_id = NEW.user_id
              AND up.driver_status = 'verified'
        ) THEN
            NEW.mode_preference := 'rider_split';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS commute_intents_clamp_mode ON public.commute_intents;
CREATE TRIGGER commute_intents_clamp_mode
BEFORE INSERT OR UPDATE ON public.commute_intents
FOR EACH ROW
EXECUTE FUNCTION public.clamp_intent_mode();
