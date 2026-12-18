-- One-active-trip: creation path participant check (pr-watch
-- 2026-12-18 19:25, fresh audit hunt, no open PRs; Gemini
-- web2api upstream 401 known/reported, NO copy/design change --
-- both trip-creation surfaces already map this exact exception
-- to the existing Arabic leave-current-group message; Issues
-- untouched).
--
-- Issue #954 made one active trip per user the rule, and
-- reserve_trip_seat / join_waitlist enforce it in both
-- directions: creator of, OR active participant on, another
-- live trip blocks. But guard_one_active_trip (the BEFORE
-- INSERT trigger on trips, last defined 20261216210000) only
-- checks trips the caller CREATED. So a rider confirmed (seat
-- held) on trip A could still publish trip B through
-- /commute/new, /matches start-split/driver-offer, or direct
-- PostgREST insert, ending up active in two lobbies at once --
-- exactly what reserve would have rejected in the opposite
-- order. Live-verified 2026-12-18: live guard def has no
-- trip_participants check.
--
-- Fix: mirror reserve_trip_seat's active definition verbatim
-- (20261218240000): boarding/in_progress always live,
-- matching/locked only while the departure window is open;
-- creator OR participant in
-- requested/confirmed/arrived_meetup/boarded. Same per-user
-- advisory lock key (hashtext(creator_id), shared with
-- reserve/leave/join_waitlist) and same exception text, so
-- the existing client error mapping keeps working unchanged.
-- Waitlist rows deliberately do NOT block creation (that is
-- the separate deliberate-policy queue item); a waiting user
-- holds no seat.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.guard_one_active_trip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.creator_id));

  IF EXISTS (
    SELECT 1
    FROM public.trips t
    WHERE (
        t.status IN ('boarding', 'in_progress')
        OR (
          t.status IN ('matching', 'locked')
          AND t.departure_window_end > now()
        )
      )
      AND (
        t.creator_id = NEW.creator_id
        OR EXISTS (
          SELECT 1 FROM public.trip_participants tp
          WHERE tp.trip_id = t.id
            AND tp.user_id = NEW.creator_id
            AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
        )
      )
  ) THEN
    RAISE EXCEPTION 'You already have an active trip';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_one_active_trip()
  FROM PUBLIC, anon, authenticated;
