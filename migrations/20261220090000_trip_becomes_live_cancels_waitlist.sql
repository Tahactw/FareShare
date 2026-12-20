-- A trip that BECOMES live after creation cancels the creator's
-- waitlist rows (Agent 2, Squad 1, issue #957 re-verification
-- 2026-12-20; NO copy/design change).
--
-- 20261220080000 closed creation-while-waitlisted for a LIVE new
-- trip, and deliberately left a non-live insert (expired window)
-- untouched. But non-live is not terminal: guard_trip_write pins
-- departure_window_end on UPDATE yet allows the creator's direct
-- forward steps matching -> locked -> boarding, and boarding is
-- live regardless of the window. So a rider waitlisted (or holding
-- the 90s offered seat) on full trip B could insert trip A with an
-- already-expired window (start within the now()-1h floor, end in
-- the past: creation leaves the wait, and join_waitlist likewise
-- allows waiting while A is expired), then PATCH A to locked and
-- boarding and stay head of B's queue while ineligible -- the exact
-- state 20261220080000 removed at creation: B's freed seat sits
-- publicly reservable ahead of the queue (offer_next_waitlisted
-- skips them), an offered hold stays locked the full 90s although
-- accept would fail the one-active check, and the stale row blocks
-- joining any other waitlist until B closes.
--
-- Fix mirrors reserve's loop verbatim (cancel waiting/offered,
-- restore an offered hold, offer_next_waitlisted), fired when a
-- trip crosses not-live -> live on UPDATE of status or
-- departure_window_end (the window arm covers a service/admin
-- window extension reviving an expired matching/locked trip; the
-- client cannot move the window, guard_trip_write pins it). A trip
-- that was already live does not re-run the loop, so the normal
-- locked -> boarding step after the join window is untouched.
--
-- Two triggers, mirroring creation: a BEFORE trigger takes only
-- the per-user advisory lock (same key as guard_one_active_trip /
-- join / accept / reserve) so the flip serializes against a
-- concurrent accept/join for the creator -- without it an accept
-- could commit against the still-committed non-live trip while the
-- boarding update is in flight. The cancel itself stays AFTER, so
-- an offer push never precedes an update a later BEFORE trigger or
-- constraint could still reject. If guard_trip_write pins a
-- disallowed transition back to OLD, the AFTER check sees no
-- crossing and does nothing; the lock alone is harmless.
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
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_creator_on_trip_becomes_live()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trips_lock_creator_on_live ON public.trips;
CREATE TRIGGER trips_lock_creator_on_live
  BEFORE UPDATE OF status, departure_window_end ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.lock_creator_on_trip_becomes_live();

CREATE OR REPLACE FUNCTION public.cancel_creator_waitlist_on_trip_live()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wait RECORD;
BEGIN
  IF NOT (
    NEW.status IN ('boarding', 'in_progress')
    OR (
      NEW.status IN ('matching', 'locked')
      AND NEW.departure_window_end > now()
    )
  ) OR (
    OLD.status IN ('boarding', 'in_progress')
    OR (
      OLD.status IN ('matching', 'locked')
      AND OLD.departure_window_end > now()
    )
  ) THEN
    RETURN NEW;
  END IF;

  FOR v_wait IN
    SELECT id, trip_id, status, seats_needed
    FROM public.trip_waitlist
    WHERE user_id = NEW.creator_id
      AND status IN ('waiting', 'offered')
    FOR UPDATE
  LOOP
    UPDATE public.trip_waitlist
    SET status = 'cancelled', offer_expires_at = NULL, updated_at = now()
    WHERE id = v_wait.id;
    IF v_wait.status = 'offered' THEN
      UPDATE public.trips
      SET seats_available = LEAST(total_seats,
                                  seats_available + v_wait.seats_needed),
          updated_at = now()
      WHERE id = v_wait.trip_id;
      PERFORM public.offer_next_waitlisted(v_wait.trip_id);
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_creator_waitlist_on_trip_live()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trips_cancel_waitlist_on_live ON public.trips;
CREATE TRIGGER trips_cancel_waitlist_on_live
  AFTER UPDATE OF status, departure_window_end ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.cancel_creator_waitlist_on_trip_live();
