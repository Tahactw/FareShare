-- Verified trip reads narrowed to pre-join + own trips (pr-watch
-- 2026-12-18, fresh audit hunt).
--
-- "Verified students read active matching trips" (20261209180000,
-- cancelled added 20261209205000) lets ANY verified student SELECT
-- EVERY trip in EVERY status forever: creator_id, exact
-- destination_point, route_polyline, gender_policy, window. The
-- 16:55 expired-matching fix (20261218320000) narrowed only the
-- anon/unverified policies; a verified account could still enumerate
-- every completed/cancelled/locked/boarding trip and every expired
-- matching trip — other students' home-area patterns, including
-- girls-only trips, long after the ride.
--
-- What the client actually reads directly from trips:
--   * pre-join sonar/lobby/matches: matching with the window open;
--   * creator: own trips in any status (mine/repeat history, and
--     lifecycle UPDATE ... RETURNING id in the lobby — the row must
--     stay selectable in the new status or the write is refused,
--     the original 20261209205000 lesson);
--   * non-cancelled participant: lobby/meetup/summary/mine in any
--     status (check_trip_participant is SECURITY DEFINER, so no
--     trips<->trip_participants RLS recursion);
--   * admin: safety queue trip labels for reported trips.
-- Nothing else needs a non-member read of a non-matching or expired
-- trip. Booking/member RPCs are SECURITY DEFINER and untouched.

DROP POLICY IF EXISTS "Verified students read active matching trips" ON public.trips;
CREATE POLICY "Verified students read active matching trips"
  ON public.trips FOR SELECT
  USING (
    public.current_user_is_admin()
    OR (
      public.current_user_is_verified()
      AND (
        (status = 'matching' AND departure_window_end > now())
        OR creator_id = public.current_auth_user_id()
        OR public.check_trip_participant(
          id,
          public.current_auth_user_id(),
          ARRAY['requested', 'confirmed', 'arrived_meetup', 'boarded',
                'completed', 'no_show']
        )
      )
    )
  );
