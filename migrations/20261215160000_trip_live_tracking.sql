-- Live trip tracking, Phase 1 (Taha, 2026-12-15: «حاجة كبيرة جدًا
-- وهنشتغل عليها كتير وهو التراكينج... عشان الأمان», Uber-style).
--
-- Privacy model: ONE ephemeral latest-position row per trip, overwritten
-- on every update — no location history is ever stored. Only the trip
-- creator can write/delete it; only the creator and active trip members
-- can read it. DRIVER TRIPS ONLY (Taha, 2026-12-15 12:53: «التراكينج
-- ده بس لو هو راكب مع سواق، لكن لو هم اجتمعوا في رحلة ده موضوع تاني
-- ملناش دعوة بيه»): student ride-split trips get NO tracking at all,
-- enforced in every policy below via trip_mode = 'driver_carpool'.
-- No anon access, no public tracking link in Phase 1. Stopping deletes
-- the row; a stale row (driver phone died) is hidden from readers after
-- 15 minutes by the SELECT policy and overwritten/deleted on next use.

CREATE TABLE IF NOT EXISTS public.trip_live_positions (
  trip_id UUID PRIMARY KEY REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  heading DOUBLE PRECISION CHECK (heading IS NULL OR (heading >= 0 AND heading < 360)),
  speed_mps DOUBLE PRECISION CHECK (speed_mps IS NULL OR speed_mps >= 0),
  accuracy_m DOUBLE PRECISION CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  -- Uber-style trip states, driven by the sharer:
  --   en_route  = on the way to the meetup point («في الطريق ليكم»)
  --   at_meetup = arrived at meetup, boarding («وصل نقطة التجمع»)
  --   started   = trip under way to destination («المشوار بدأ»)
  --   arrived   = reached destination («وصلنا بالسلامة»); the client
  --               deletes the row right after showing this state.
  state TEXT NOT NULL DEFAULT 'en_route'
    CHECK (state IN ('en_route', 'at_meetup', 'started', 'arrived')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.trip_live_positions ENABLE ROW LEVEL SECURITY;

-- Read: creator, or an active member of THIS trip, and only while the
-- position is fresh. Leaving the trip (participant status changes)
-- immediately ends read access.
DROP POLICY IF EXISTS trip_live_positions_select_members ON public.trip_live_positions;
CREATE POLICY trip_live_positions_select_members
ON public.trip_live_positions
FOR SELECT
USING (
  updated_at > now() - interval '15 minutes'
  AND EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = trip_live_positions.trip_id
      AND t.trip_mode = 'driver_carpool'
  )
  AND (
    user_id = public.current_auth_user_id()
    OR public.check_trip_participant(
         trip_live_positions.trip_id,
         public.current_auth_user_id(),
         ARRAY['confirmed', 'arrived_meetup', 'boarded']
       )
  )
);

-- Write: only the trip creator can share, and only as themselves.
DROP POLICY IF EXISTS trip_live_positions_insert_creator ON public.trip_live_positions;
CREATE POLICY trip_live_positions_insert_creator
ON public.trip_live_positions
FOR INSERT
WITH CHECK (
  user_id = public.current_auth_user_id()
  AND EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = trip_live_positions.trip_id
      AND t.creator_id = public.current_auth_user_id()
      AND t.trip_mode = 'driver_carpool'
  )
);

DROP POLICY IF EXISTS trip_live_positions_update_creator ON public.trip_live_positions;
CREATE POLICY trip_live_positions_update_creator
ON public.trip_live_positions
FOR UPDATE
USING (user_id = public.current_auth_user_id())
WITH CHECK (
  user_id = public.current_auth_user_id()
  AND EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = trip_live_positions.trip_id
      AND t.creator_id = public.current_auth_user_id()
      AND t.trip_mode = 'driver_carpool'
  )
);

-- Stop sharing = delete the row. Only the sharer can.
DROP POLICY IF EXISTS trip_live_positions_delete_own ON public.trip_live_positions;
CREATE POLICY trip_live_positions_delete_own
ON public.trip_live_positions
FOR DELETE
USING (user_id = public.current_auth_user_id());

REVOKE ALL ON public.trip_live_positions FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.trip_live_positions TO authenticated;
GRANT ALL ON public.trip_live_positions TO service_role;

-- Server-stamp updated_at so a client cannot fake freshness.
CREATE OR REPLACE FUNCTION public.touch_trip_live_position()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trip_live_positions_touch ON public.trip_live_positions;
CREATE TRIGGER trip_live_positions_touch
BEFORE INSERT OR UPDATE ON public.trip_live_positions
FOR EACH ROW EXECUTE FUNCTION public.touch_trip_live_position();

-- Realtime: members subscribe to postgres_changes on this table;
-- RLS above decides who actually receives rows.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'trip_live_positions'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.trip_live_positions;
  END IF;
END;
$$;
