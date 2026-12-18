-- Family-share link membership recheck (pr-watch 2026-12-18 11:55,
-- NEXT QUEUE from the 11:29 trip-switch hunt; Gemini web2api
-- down/401 known/reported, NO copy/design change).
--
-- Verified on main (get_shared_trip as of 20261218170000): the public
-- read checks token hash, revoked_at, expiry, and trip status, but
-- never that link.created_by is STILL a member of the trip. A rider
-- who creates a family link and then leaves, is removed by the
-- creator (20261218110000), or switches to another trip
-- (reserve_trip_seat p_replace_trip_id) keeps a live link exposing
-- the driver's first name, car, and fresh live position until the
-- 12h expiry or trip end -- even though Taha's approval (2026-12-18
-- 07:24 EET) was for a member-created link the member can revoke.
-- The departed member also cannot be relied on to revoke it, and a
-- later rejoin would silently resurrect the same link.
--
-- Fix, three layers:
--   1. get_shared_trip (otherwise identical to 20261218170000)
--      additionally requires link.created_by to still be the trip
--      creator or an active participant (confirmed / arrived_meetup
--      / boarded -- the same member set as
--      trip_share_caller_is_member). The participant check is a
--      direct EXISTS inside this SECURITY DEFINER function, NOT
--      check_trip_participant: that helper is caller-pinned since
--      20261218020000 (returns false unless p_user_id is the caller),
--      so it would false-negative every participant-created link on
--      the anon family read.
--   2. A trigger on trip_participants revokes the member's live
--      links for that trip the moment their status leaves the active
--      set (or their row is deleted), so the link dies in the same
--      transaction as the leave/removal/switch and cannot resurrect
--      on rejoin -- the member creates a fresh link instead.
--   3. Backfill: revoke any already-orphaned live links whose
--      creator is no longer a member.

CREATE OR REPLACE FUNCTION public.get_shared_trip(p_token TEXT)
RETURNS TABLE (
  status TEXT,
  destination_label TEXT,
  meetup_name TEXT,
  departure_window_start TIMESTAMPTZ,
  departure_window_end TIMESTAMPTZ,
  driver_first_name TEXT,
  vehicle_label TEXT,
  live_lat DOUBLE PRECISION,
  live_lng DOUBLE PRECISION,
  live_state TEXT,
  live_updated_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    t.status,
    t.destination_label,
    mp.name,
    t.departure_window_start,
    t.departure_window_end,
    CASE WHEN t.trip_mode = 'driver_carpool'
         THEN split_part(up.full_name, ' ', 1) END,
    CASE WHEN t.trip_mode = 'driver_carpool'
         THEN NULLIF(btrim(concat_ws(' ',
                t.vehicle_color, t.vehicle_make, t.vehicle_model)), '')
    END,
    pos.lat,
    pos.lng,
    pos.state,
    pos.updated_at,
    link.expires_at
  FROM public.trip_share_links link
  JOIN public.trips t ON t.id = link.trip_id
  LEFT JOIN public.campus_meetup_points mp ON mp.id = t.meetup_point_id
  LEFT JOIN public.user_profiles up ON up.user_id = t.creator_id
  LEFT JOIN public.trip_live_positions pos
    ON pos.trip_id = t.id
   AND t.trip_mode = 'driver_carpool'
   AND pos.user_id = t.creator_id
   AND pos.updated_at > now() - interval '15 minutes'
   AND (
     t.status IN ('boarding', 'in_progress')
     OR (t.status IN ('matching', 'locked')
         AND t.departure_window_end > now())
   )
  WHERE p_token ~ '^[0-9a-f]{48}$'
    AND link.token_hash =
        encode(extensions.digest(p_token, 'sha256'), 'hex')
    AND link.revoked_at IS NULL
    AND link.expires_at > now()
    AND t.status IN ('matching', 'locked', 'boarding', 'in_progress')
    AND NOT (t.status IN ('matching', 'locked')
             AND t.departure_window_end <= now())
    -- The link's creator must still be on the trip: creator, or an
    -- active participant. Direct EXISTS (see header) -- never
    -- check_trip_participant here.
    AND (
      t.creator_id = link.created_by
      OR EXISTS (
        SELECT 1 FROM public.trip_participants tp
        WHERE tp.trip_id = t.id
          AND tp.user_id = link.created_by
          AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded')
      )
    );
$$;
REVOKE ALL ON FUNCTION public.get_shared_trip(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_shared_trip(TEXT)
  TO anon, authenticated;

-- Revoke a member's live share links for a trip when they leave the
-- active participant set, in the same transaction.
CREATE OR REPLACE FUNCTION public.revoke_share_links_on_member_exit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    UPDATE public.trip_share_links
    SET revoked_at = now()
    WHERE trip_id = OLD.trip_id
      AND created_by = OLD.user_id
      AND revoked_at IS NULL;
    RETURN OLD;
  END IF;
  IF OLD.status IN ('confirmed', 'arrived_meetup', 'boarded')
     AND NEW.status NOT IN ('confirmed', 'arrived_meetup', 'boarded') THEN
    UPDATE public.trip_share_links
    SET revoked_at = now()
    WHERE trip_id = NEW.trip_id
      AND created_by = NEW.user_id
      AND revoked_at IS NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_share_links_on_member_exit()
  FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trip_participants_revoke_share_links_on_exit
  ON public.trip_participants;
CREATE TRIGGER trip_participants_revoke_share_links_on_exit
AFTER UPDATE OF status OR DELETE ON public.trip_participants
FOR EACH ROW EXECUTE FUNCTION public.revoke_share_links_on_member_exit();

-- Backfill: kill live links whose creator is already off the trip.
UPDATE public.trip_share_links link
SET revoked_at = now()
FROM public.trips t
WHERE t.id = link.trip_id
  AND link.revoked_at IS NULL
  AND t.creator_id <> link.created_by
  AND NOT EXISTS (
    SELECT 1 FROM public.trip_participants tp
    WHERE tp.trip_id = t.id
      AND tp.user_id = link.created_by
      AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded')
  );
