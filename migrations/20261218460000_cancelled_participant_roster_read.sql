-- Cancelled participant roster read narrowing (remy-work
-- 2026-12-18 21:29, fresh audit hunt, no open PRs; Gemini via
-- Notebook GO-WITH-EDITS, NO copy/design change; Issues untouched).
--
-- trip_participants_select_participant_or_creator
-- (20261209203000, live-verified pg_policies qual 2026-12-18)
-- grants roster read when user_id = caller OR
-- check_trip_participant(trip_id, caller) OR caller is the trip
-- creator -- with NO status array. check_trip_participant
-- (20261218020000) treats an omitted p_statuses as any status, so
-- a cancelled row (left voluntarily, removed_by_creator, switched
-- trip) qualifies forever: direct PostgREST
-- GET /trip_participants?trip_id=eq.<id> returns every participant
-- row, including other cancelled rows get_trip_members hides,
-- with user_id, role, seats_reserved, dropoff_label,
-- dropoff_point, arrived_at, boarded_at, cancelled_at,
-- cancellation_reason and intent_id. That is exactly the
-- post-exit surveillance the verified trip-read narrowing
-- (20261218330000) and get_trip_members (non-cancelled only)
-- were built to prevent; the roster table was missed. Lobby
-- messages already require confirmed/arrived_meetup/boarded/
-- completed.
--
-- Fix: pass the same non-cancelled status array as
-- 20261218330000 / get_trip_members. Own-row read (home/mine/
-- summary after leaving, own cancelled status) and creator
-- history read are unchanged; active lobby/meetup/summary
-- rosters are unchanged (confirmed/arrived_meetup/boarded/
-- completed/no_show all stay). A cancelled caller now sees only
-- their own row. Policy otherwise verbatim from 20261209203000
-- (current_auth_user_id() text ids, no TO clause added).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

DROP POLICY IF EXISTS trip_participants_select_participant_or_creator
  ON public.trip_participants;
CREATE POLICY trip_participants_select_participant_or_creator
ON public.trip_participants
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.check_trip_participant(
         trip_participants.trip_id, public.current_auth_user_id(),
         ARRAY['requested', 'confirmed', 'arrived_meetup', 'boarded',
               'completed', 'no_show']
       )
    OR EXISTS (
        SELECT 1
        FROM public.trips AS t
        WHERE t.id = trip_participants.trip_id
          AND t.creator_id = public.current_auth_user_id()
    )
);
