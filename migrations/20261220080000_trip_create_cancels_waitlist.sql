-- Trip creation cancels the creator's waitlist rows (remy-work
-- 2026-12-20 07:29, NEXT QUEUE trip-creation-while-waitlisted;
-- fleet PRs #1334/#1335 merged by pr-watch mid-run, #1132 held
-- unchanged on money-copy fix; Gemini via API CLI flash-lite
-- after Hydrogen daily rate-limit 429 GO on cancel-over-block,
-- NO copy/design change; Issues untouched).
--
-- One-active-trip coherence, last open direction: reserve_trip_seat
-- cancels the caller's active waitlist rows (20261218240000) and
-- join_waitlist refuses riders on a live trip, and creation blocks
-- creators/participants of another live trip (20261218390000) --
-- but creation never touched waitlist rows. A rider waitlisted on
-- full trip B (or holding its 90s offered seat) could create trip
-- A and stay head of B's queue while ineligible: offer_next_
-- waitlisted skips them so B's freed seat sits publicly reservable
-- ahead of the queue, an offered hold stays locked the full 90s
-- although accept would fail the one-active check, and the stale
-- row blocks joining any other waitlist (one-active-wait index)
-- until B closes. Live probe 2026-12-20: 0 active waits,
-- guard_one_active_trip has no trip_waitlist reference.
--
-- Fix mirrors reserve's loop verbatim (cancel waiting/offered,
-- restore an offered hold, offer_next_waitlisted) in an AFTER
-- INSERT trigger: the booking/creation is already written, so an
-- offer push never precedes a creation that a later BEFORE
-- trigger or constraint could still reject (reserve runs its loop
-- last for the same reason). Only a LIVE new trip cancels (same
-- live definition as guard_one_active_trip); a non-live insert
-- (expired window, closed status) leaves the wait untouched. The
-- per-user advisory lock from guard_one_active_trip is still held
-- in this transaction, serializing against join/leave/accept/
-- reserve for the same user. Gemini suggested folding this into
-- the BEFORE guard; its sketch omitted the offered-hold seat
-- restore, and the intermediate state it worried about is not
-- observable outside the transaction.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.cancel_creator_waitlist_on_trip_create()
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

REVOKE ALL ON FUNCTION public.cancel_creator_waitlist_on_trip_create()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trips_cancel_waitlist_on_create ON public.trips;
CREATE TRIGGER trips_cancel_waitlist_on_create
  AFTER INSERT ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.cancel_creator_waitlist_on_trip_create();
