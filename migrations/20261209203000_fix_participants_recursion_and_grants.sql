-- Authenticated-QA fixes (found by the end-to-end SDK test, 2026-12-09):
-- 1. trip_participants SELECT policy EXISTS-queried trip_participants itself,
--    so every read/update of participants — and every policy that checks
--    participation (trip_messages) — died with 42P17 infinite recursion.
--    Route those checks through a SECURITY DEFINER helper instead.
-- 2. settlements had NO insert/update policy at all: riders could never
--    create a settlement and drivers could never confirm one (RLS deny).
-- 3. find_matching_trips was ALTERed to SECURITY DEFINER with
--    search_path = public only, so PostGIS (extensions schema) vanished:
--    "function st_distance(extensions.geography, extensions.geography)
--    does not exist" on every match attempt.
-- 4. reserve_trip_seat never received an EXECUTE grant, so reserving a
--    seat was "permission denied for function" for every signed-in user.

CREATE OR REPLACE FUNCTION public.check_trip_participant(
  p_trip_id UUID,
  p_user_id TEXT,
  p_statuses TEXT[] DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = p_user_id
      AND (p_statuses IS NULL OR status = ANY(p_statuses))
  );
$$;

GRANT EXECUTE ON FUNCTION public.check_trip_participant(UUID, TEXT, TEXT[])
  TO anon, authenticated, service_role;

DROP POLICY IF EXISTS trip_participants_select_participant_or_creator
  ON public.trip_participants;
CREATE POLICY trip_participants_select_participant_or_creator
ON public.trip_participants
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.check_trip_participant(
         trip_participants.trip_id, public.current_auth_user_id()
       )
    OR EXISTS (
        SELECT 1
        FROM public.trips AS t
        WHERE t.id = trip_participants.trip_id
          AND t.creator_id = public.current_auth_user_id()
    )
);

DROP POLICY IF EXISTS "Participants read lobby messages" ON public.trip_messages;
CREATE POLICY "Participants read lobby messages"
  ON public.trip_messages FOR SELECT
  USING (
    public.check_trip_participant(
      trip_messages.trip_id,
      public.current_auth_user_id(),
      ARRAY['confirmed', 'arrived_meetup', 'boarded', 'completed']
    )
  );

DROP POLICY IF EXISTS trip_messages_insert_active_participant ON public.trip_messages;
CREATE POLICY trip_messages_insert_active_participant
ON public.trip_messages
FOR INSERT
WITH CHECK (
    sender_id = public.current_auth_user_id()
    AND public.check_trip_participant(
          trip_messages.trip_id,
          public.current_auth_user_id(),
          ARRAY['confirmed', 'arrived_meetup', 'boarded']
        )
);

CREATE POLICY settlements_insert_payer
ON public.settlements
FOR INSERT
WITH CHECK (
    payer_id = public.current_auth_user_id()
    AND public.check_trip_participant(
          settlements.trip_id,
          public.current_auth_user_id(),
          ARRAY['confirmed', 'arrived_meetup', 'boarded', 'completed']
        )
    AND EXISTS (
        SELECT 1 FROM public.trips AS t
        WHERE t.id = settlements.trip_id
          AND t.creator_id = settlements.payee_id
    )
);

CREATE POLICY settlements_update_payer_or_payee
ON public.settlements
FOR UPDATE
USING (
    payer_id = public.current_auth_user_id()
    OR payee_id = public.current_auth_user_id()
)
WITH CHECK (
    payer_id = public.current_auth_user_id()
    OR payee_id = public.current_auth_user_id()
);

ALTER FUNCTION public.find_matching_trips(UUID)
  SET search_path = public, extensions;

GRANT EXECUTE ON FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT)
  TO authenticated, service_role;
