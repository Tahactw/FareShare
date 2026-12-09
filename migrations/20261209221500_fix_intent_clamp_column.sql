-- Corrective: the clamp function in 20261209220000 referenced a column name
-- that does not exist on commute_intents (the real column is preferred_mode),
-- which broke every intent insert. Replace the function with the correct one.
CREATE OR REPLACE FUNCTION public.clamp_intent_mode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.preferred_mode IN ('driver_carpool', 'either') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.user_profiles AS up
            WHERE up.user_id = NEW.user_id
              AND up.driver_status = 'verified'
        ) THEN
            NEW.preferred_mode := 'rider_split';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
