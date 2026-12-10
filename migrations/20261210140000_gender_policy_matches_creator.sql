-- 2026-12-10 ~13:58 EET — Remy — gender policy must match the creator (Taha).
-- «متخليش اكاونت ذكر يعمل رحلة للبنات بس والعكس»
-- A male account cannot create a female_only trip/intent and vice versa.
-- Enforced on trips and commute_intents, insert and policy update.

CREATE OR REPLACE FUNCTION public.guard_gender_policy_matches_creator()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_creator_id TEXT;
  v_gender TEXT;
BEGIN
  IF TG_TABLE_NAME = 'trips' THEN
    v_creator_id := NEW.creator_id;
  ELSE
    v_creator_id := NEW.user_id;
  END IF;

  IF NEW.gender_policy = 'female_only' OR NEW.gender_policy = 'male_only' THEN
    SELECT gender INTO v_gender
    FROM public.user_profiles
    WHERE user_id = v_creator_id;

    IF NEW.gender_policy = 'female_only' AND v_gender IS DISTINCT FROM 'female' THEN
      RAISE EXCEPTION 'Gender policy does not match creator gender';
    END IF;
    IF NEW.gender_policy = 'male_only' AND v_gender IS DISTINCT FROM 'male' THEN
      RAISE EXCEPTION 'Gender policy does not match creator gender';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trips_gender_policy_guard ON public.trips;
CREATE TRIGGER trips_gender_policy_guard
  BEFORE INSERT OR UPDATE OF gender_policy ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_gender_policy_matches_creator();

DROP TRIGGER IF EXISTS intents_gender_policy_guard ON public.commute_intents;
CREATE TRIGGER intents_gender_policy_guard
  BEFORE INSERT OR UPDATE OF gender_policy ON public.commute_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_gender_policy_matches_creator();
