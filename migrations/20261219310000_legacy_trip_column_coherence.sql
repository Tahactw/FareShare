-- Legacy trip-column coherence CHECKs (pr-watch
-- 2026-12-19 11:25, fleet PR #1132 held unchanged b5d3a29
-- on money-copy fix, no other open PRs; Gemini skipped per
-- Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design
-- change; Issues untouched).
--
-- Audit vs code + live probe (3 trips: 0 estimated fare,
-- 0 actual fare, 0 route_polyline, 0 estimated_distance):
-- 1. trips.estimated_total_fare_egp / actual_total_fare_egp:
--    no live writer sets either. guard_trip_write NULLs both
--    on INSERT (before the admin/service bypass) and pins
--    OLD on UPDATE; every client publish sends null. Rider-
--    split share is agreed in chat (terms: no fixed platform
--    price), yet guard_settlement_insert/update and the
--    summary still compute the split share from
--    coalesce(actual, estimated, 0). The table only caps
--    0..20000, so an admin/service UPDATE bypass (guard
--    returns NEW untouched) or a guard replacement could
--    store an invented fare and every split rider's
--    server-computed cash share would follow a number
--    nobody agreed to -- the exact unconsented-share hole
--    the 2026-12-17 insert-nulling closed for clients, one
--    layer up.
-- 2. trips.route_polyline / estimated_distance_km: same
--    shape. Guard NULLs both on non-admin INSERT (a forged
--    polyline threaded through all corridors matched every
--    intent via ST_DWithin) and pins OLD on UPDATE; nothing
--    in src/ writes or renders them. Table only caps
--    polyline points / distance range, so a bypass write
--    could resurrect a route that matching still reads
--    (ST_Distance over route_polyline in intent matching).
--
-- Fix: CHECKs at exactly the writer forms (all four values
-- are constant NULL across every live writer), mirroring
-- the legacy profile-column CHECKs (20261219300000). A
-- future fare-entry or route feature reopens its column
-- with its own migration, deliberately.
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_no_legacy_fare;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_no_legacy_fare
  CHECK (estimated_total_fare_egp IS NULL
         AND actual_total_fare_egp IS NULL);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_no_legacy_route;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_no_legacy_route
  CHECK (route_polyline IS NULL
         AND estimated_distance_km IS NULL);
