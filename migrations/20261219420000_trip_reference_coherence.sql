-- Trip reference coherence: own vehicle + same-campus meetup
-- (pr-watch 2026-12-19 15:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs live catalog: a driver trip's vehicle must be the
-- creator's own car (one car per driver) and its meetup point
-- must belong to the trip's campus, but both pairings lived
-- only in guard_trip_write -- it looks the vehicle up with
-- v.driver_id = NEW.creator_id and the meetup point with
-- mp.campus_id = NEW.campus_id, then returns NEW untouched
-- for postgres/service_role/admin. The table FKs were
-- single-column (vehicle_id -> vehicles.id, meetup_point_id
-- -> campus_meetup_points.id), so an admin/service bypass
-- write or a guard replacement could store a trip pointing
-- at another driver's car -- and the insert snapshot, which
-- runs before the bypass and selects by vehicle_id alone,
-- would freeze that other driver's make/model/color/plate
-- onto the trip riders are shown -- or a meetup point on a
-- different campus than the trip states. Live probe
-- 2026-12-19: 3 trips, 1 with vehicle, 3 with meetup point,
-- 0 mismatched on either pairing; no src embed of vehicles
-- or campus_meetup_points from trips, so no PostgREST embed
-- inference breaks.
--
-- Fix: composite FKs at exactly the guard forms. The UNIQUE
-- (id, driver_id) / (id, campus_id) keys exist only as
-- composite-FK targets (id is already the PK). MATCH SIMPLE
-- keeps vehicle_id NULL legal for rider_split and
-- meetup_point_id NULL legal, as today; delete behaviour
-- stays the existing default (NO ACTION).
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS vehicles_id_driver_id_key;
ALTER TABLE public.vehicles
  ADD CONSTRAINT vehicles_id_driver_id_key
  UNIQUE (id, driver_id);

ALTER TABLE public.campus_meetup_points
  DROP CONSTRAINT IF EXISTS campus_meetup_points_id_campus_id_key;
ALTER TABLE public.campus_meetup_points
  ADD CONSTRAINT campus_meetup_points_id_campus_id_key
  UNIQUE (id, campus_id);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS trips_vehicle_id_fkey;
ALTER TABLE public.trips
  ADD CONSTRAINT trips_vehicle_id_fkey
  FOREIGN KEY (vehicle_id, creator_id)
  REFERENCES public.vehicles(id, driver_id);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS trips_meetup_point_id_fkey;
ALTER TABLE public.trips
  ADD CONSTRAINT trips_meetup_point_id_fkey
  FOREIGN KEY (meetup_point_id, campus_id)
  REFERENCES public.campus_meetup_points(id, campus_id);
