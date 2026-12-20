-- A trip that BECOMES live must not put its creator in two live
-- trips (remy-work 2026-12-20, NEXT QUEUE participant expired-trip
-- flip; Gemini via API CLI flash-lite GO-WITH-CHANGES block-the-flip;
-- NO design change, lobby error copy reuses the existing
-- already-active Arabic sentence).
--
-- One-active-trip is enforced at INSERT (guard_one_active_trip,
-- creator or active participant of another live trip), at
-- reserve_trip_seat and at join_waitlist. But a non-live trip is not
-- terminal: create trip A with an already-expired window (allowed),
-- reserve a seat on live trip B (allowed, A is not live), then PATCH
-- A matching -> locked -> boarding (guard_trip_write allows the
-- creator's forward steps and pins the window; boarding is live
-- regardless of the window) and the creator is suddenly creator of
-- live A AND participant of live B. Symmetric: expired A, then
-- create live B, then flip A = creator of two live trips. A
-- service/admin window extension reviving expired matching/locked A
-- has the same shape.
--
-- Fix extends the BEFORE crossing trigger from 20261220090000: it
-- already fires only on the not-live -> live crossing (same live
-- definition: boarding/in_progress always, matching/locked while
-- the window is open), already takes the per-user advisory lock
-- (hashtext(creator_id), the same user-global key reserve / join /
-- accept / leave / create take, so the flip serializes against a
-- concurrent booking for this user in either role), and runs
-- alphabetically after trips_guard_write, so NEW is the final,
-- guard-pinned row -- a transition guard_trip_write pins back to
-- OLD is not a crossing and never raises. After the lock, raise the
-- same 'You already have an active trip' exception creation raises
-- if the creator is creator or active participant
-- (requested/confirmed/arrived_meetup/boarded, mirroring reserve)
-- of ANOTHER live trip. Blocking the flip (not auto-cancelling the
-- seat on B or trip A) leaves both trips untouched for the user to
-- resolve manually; the lobby maps the exception to Arabic.
--
-- Scope: the creator (the actor flipping) only. Other participants
-- of A who booked elsewhere while A was expired are not checked --
-- blocking the whole trip for one rider, or auto-cancelling them,
-- is a separate product call, flagged in AGENT_STATE.md. The
-- waitlist cancel on the same crossing (20261220090000 AFTER
-- trigger) is unchanged and now only runs when the flip succeeds.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.lock_creator_on_trip_becomes_live()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (
    NEW.status IN ('boarding', 'in_progress')
    OR (
      NEW.status IN ('matching', 'locked')
      AND NEW.departure_window_end > now()
    )
  ) AND NOT (
    OLD.status IN ('boarding', 'in_progress')
    OR (
      OLD.status IN ('matching', 'locked')
      AND OLD.departure_window_end > now()
    )
  ) THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW.creator_id));

    IF EXISTS (
      SELECT 1
      FROM public.trips t
      WHERE t.id <> NEW.id
        AND (
          t.status IN ('boarding', 'in_progress')
          OR (
            t.status IN ('matching', 'locked')
            AND t.departure_window_end > now()
          )
        )
        AND (
          t.creator_id = NEW.creator_id
          OR EXISTS (
            SELECT 1
            FROM public.trip_participants tp
            WHERE tp.trip_id = t.id
              AND tp.user_id = NEW.creator_id
              AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
          )
        )
    ) THEN
      RAISE EXCEPTION 'You already have an active trip';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_creator_on_trip_becomes_live()
  FROM PUBLIC, anon, authenticated;
