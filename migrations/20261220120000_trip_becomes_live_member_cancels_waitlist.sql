-- A trip that BECOMES live cancels EVERY member's waitlist rows,
-- not only the creator's (remy-work 2026-12-20; Gemini via API CLI
-- flash-lite after Hydrogen high-demand GO-WITH-CHANGES sorted
-- order, audited below; NO copy/design change).
--
-- 20261220090000 cancels the creator's waiting/offered rows when a
-- trip crosses not-live -> live, and 20261220110000 blocks the flip
-- when any member is active on another live trip -- but a waitlist
-- row is not an active trip, so it never blocks. Participant P of
-- expired-window trip A may legally wait on full live trip B
-- (join_waitlist refuses only riders on a LIVE trip, and A is not
-- live), and flipping A live then left P active on A while still
-- head of / offered on B: accept would fail the one-active check,
-- an offered 90s seat hold stayed locked, B's freed seat sat
-- reservable ahead of the queue, and the stale row blocked P from
-- joining any other waitlist -- the exact state reserve, live
-- creation and the creator flip already remove.
--
-- Fix extends the same AFTER crossing trigger function (name and
-- trigger unchanged) from the creator to the creator plus every
-- active participant (requested/confirmed/arrived_meetup/boarded,
-- mirroring the BEFORE lock set in 20261220110000, whose sorted
-- per-user advisory locks already serialize the flip against a
-- concurrent join/accept by any member). Rows are cancelled in
-- sorted user_id order (Gemini's condition); each member holds at
-- most one active wait, so no row can be released twice. All rows
-- are cancelled and offered holds restored FIRST, then
-- offer_next_waitlisted runs once per affected trip in sorted
-- order, so an intermediate offer can never land on another member
-- whose row is about to be cancelled (offer_next also skips riders
-- active on another live trip, and this trip is already live in
-- the same transaction). A trip that was already live does not
-- re-run the loop.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.cancel_creator_waitlist_on_trip_live()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_wait RECORD;
  v_trip_id UUID;
  v_affected UUID[] := ARRAY[]::UUID[];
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
    SELECT w.id, w.trip_id, w.status, w.seats_needed
    FROM public.trip_waitlist w
    WHERE w.status IN ('waiting', 'offered')
      AND w.user_id IN (
        SELECT NEW.creator_id
        UNION
        SELECT tp.user_id
        FROM public.trip_participants tp
        WHERE tp.trip_id = NEW.id
          AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
      )
    ORDER BY w.user_id, w.id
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
      IF NOT (v_wait.trip_id = ANY (v_affected)) THEN
        v_affected := v_affected || v_wait.trip_id;
      END IF;
    END IF;
  END LOOP;

  FOR v_trip_id IN
    SELECT DISTINCT t FROM unnest(v_affected) AS t ORDER BY t
  LOOP
    PERFORM public.offer_next_waitlisted(v_trip_id);
  END LOOP;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_creator_waitlist_on_trip_live()
  FROM PUBLIC, anon, authenticated;
