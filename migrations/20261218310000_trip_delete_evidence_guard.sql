-- Trip-delete evidence guard (2026-12-18, Remy remy-work audit hunt;
-- Gemini web2api upstream 401 known/reported, no copy/design change).
--
-- Verified on main + live 2026-12-18: guard_trip_delete lets the
-- creator DELETE a 'matching' trip once every other participant is
-- cancelled. That path exists for one legitimate reason only: the
-- publish flows (commute/new, matches) delete a just-created trip
-- when the host participant row fails, so no orphan is left behind.
--
-- But settlements, trip_waitlist and trip_messages all reference
-- trips(id) ON DELETE CASCADE, and none of them is checked:
--   * a settlement is insertable while the trip is still matching
--     (payer confirmed; guard_settlement_insert has no trip-status
--     gate), so payer joins, records the cash settlement, leaves
--     (cancelled) — then the creator deletes the trip and the
--     payment record is gone;
--   * waiting/offered waitlist rows cascade away silently, with no
--     notification to the waiters who lose their place;
--   * other members' lobby messages cascade away, erasing chat
--     evidence a safety report may later need.
--
-- Block the creator delete when any of those rows exist. The
-- orphan-cleanup path is untouched: a just-created trip has no
-- settlements, no waitlist and no other members' messages.
-- leave_trip remains the exit for a trip with history.
--
-- SECURITY DEFINER is load-bearing: as invoker, the EXISTS checks
-- run under the creator's RLS, and trip_waitlist_select_own hides
-- other users' waitlist rows from the creator — the waitlist check
-- would never fire (proven in the rollback probe). With definer,
-- current_user is the owner, so the bypass keys off the JWT claims
-- instead: no auth uid (direct SQL / service_role) or admin.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.guard_trip_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN OLD;
  END IF;
  IF OLD.status <> 'matching' OR EXISTS (
    SELECT 1 FROM public.trip_participants tp
    WHERE tp.trip_id = OLD.id AND tp.user_id <> OLD.creator_id
      AND tp.status <> 'cancelled'
  ) OR EXISTS (
    SELECT 1 FROM public.settlements s
    WHERE s.trip_id = OLD.id
  ) OR EXISTS (
    SELECT 1 FROM public.trip_waitlist w
    WHERE w.trip_id = OLD.id
      AND w.status IN ('waiting', 'offered')
  ) OR EXISTS (
    SELECT 1 FROM public.trip_messages m
    WHERE m.trip_id = OLD.id AND m.sender_id <> OLD.creator_id
  ) THEN
    RAISE EXCEPTION 'trip_delete_not_allowed' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
