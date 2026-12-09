-- Round 15 (2026-12-10, ~00:40 EET) — fix trips INSERT policy.
--
-- PROBLEM (proven live by SDK probe, 2026-12-10): migration
-- 20261209220000_driver_role_enforcement.sql made trips_insert_verified_creator
-- require driver_status='verified' for EVERY trip insert. But the only trip
-- insert in the whole app is a rider_split lobby created by any verified
-- student (src/app/matches/page.tsx startSplitLobby). Result: every
-- non-driver student who taps "start a split lobby" gets an RLS rejection
-- («معرفناش نفتح اللوبي دلوقتي»). The role test only checked that a rider
-- CANNOT insert a driver_carpool trip — it never checked that a rider CAN
-- insert a rider_split trip, so the regression went unnoticed.
--
-- FIX: rider_split stays open to any verified student; driver_carpool still
-- requires a verified driver. trip_mode is CHECK-constrained to exactly
-- ('driver_carpool', 'rider_split'), so the two branches are exhaustive.
--
-- *** NOT YET APPLIED *** — the AWS login session expired overnight
-- (2026-12-10) and `aws amplifygen3 db query` cannot run until Taha
-- re-authenticates (`aws login --profile remy`). DO NOT mark this applied
-- until someone runs it and re-runs the R15 SDK probe
-- (~/workspace/fareshare-build/r15-trip-insert-probe.mjs) showing:
--   RIDER rider_split insert: SUCCEEDED
--   RIDER driver_carpool insert: BLOCKED (role-test.mjs already covers this)
--   ADMIN driver_carpool insert: SUCCEEDED

DROP POLICY IF EXISTS trips_insert_verified_creator ON public.trips;

CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND public.current_user_is_verified()
    AND (
        trip_mode = 'rider_split'
        OR (
            trip_mode = 'driver_carpool'
            AND EXISTS (
                SELECT 1
                FROM public.user_profiles AS up
                WHERE up.user_id = public.current_auth_user_id()
                  AND up.driver_status = 'verified'
            )
        )
    )
);
