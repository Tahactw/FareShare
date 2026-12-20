-- A trip that BECOMES live must not put ANY of its members in two
-- live trips (remy-work 2026-12-20, NEXT QUEUE other-participants
-- expired-trip flip; Gemini via API CLI flash-lite after Hydrogen
-- high-demand GO option A block-the-flip, sorted per-user locks,
-- requested included; NO design change, lobby copy is Gemini's
-- meaning in plain Egyptian).
--
-- 20261220100000 blocks the flip when the CREATOR is active on
-- another live trip, but scoped itself to the creator: another
-- participant P of expired-window trip A could reserve on live
-- trip B while A was not live (allowed, A holds no live seat), and
-- flipping A live then left P active in two live trips -- seat
-- held in both, no-show in one, one-active invariant broken.
--
-- Fix extends the same BEFORE crossing trigger: on the not-live ->
-- live crossing, take the per-user advisory lock (hashtext(user_id),
-- the same user-global key create/reserve/join/accept/leave take)
-- for the creator AND every active participant of this trip, in
-- sorted user_id order, so the flip serializes against a concurrent
-- booking by any member in either role and two flips sharing
-- members cannot deadlock. Then the existing creator check, then:
-- raise 'A trip member already has an active trip' if any active
-- participant (requested/confirmed/arrived_meetup/boarded, mirroring
-- reserve) other than the creator is creator or active participant
-- of ANOTHER live trip (same live definition). Blocking (not
-- auto-cancelling P's seat on A or B) leaves both trips untouched;
-- the creator can remove the member with the existing lobby UI or
-- wait for B to end, then flip. The conflicting member is not named
-- (no cross-trip booking history leaked in an error). Waitlist rows
-- hold no seat and stay the AFTER trigger's business.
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
    PERFORM pg_advisory_xact_lock(hashtext(u))
    FROM (
      SELECT NEW.creator_id AS u
      UNION
      SELECT tp.user_id
      FROM public.trip_participants tp
      WHERE tp.trip_id = NEW.id
        AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
    ) members
    ORDER BY u;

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

    IF EXISTS (
      SELECT 1
      FROM public.trip_participants member
      JOIN public.trips t
        ON t.id <> NEW.id
        AND (
          t.status IN ('boarding', 'in_progress')
          OR (
            t.status IN ('matching', 'locked')
            AND t.departure_window_end > now()
          )
        )
        AND (
          t.creator_id = member.user_id
          OR EXISTS (
            SELECT 1
            FROM public.trip_participants tp
            WHERE tp.trip_id = t.id
              AND tp.user_id = member.user_id
              AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
          )
        )
      WHERE member.trip_id = NEW.id
        AND member.user_id <> NEW.creator_id
        AND member.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
    ) THEN
      RAISE EXCEPTION 'A trip member already has an active trip';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_creator_on_trip_becomes_live()
  FROM PUBLIC, anon, authenticated;
