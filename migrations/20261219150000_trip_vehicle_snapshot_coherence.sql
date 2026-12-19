-- Trip vehicle-snapshot coherence (pr-watch 2026-12-19 05:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix, no
-- other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Continuation of the 04:55 trip-mode coherence CHECK
-- (20261219120000: driver_carpool => vehicle + positive price,
-- rider_split => neither). The frozen vehicle snapshot riders
-- identify the car by (make/model/year/color/plate, added
-- 20261217030000) was left to guard_trip_write alone: on INSERT
-- it copies the snapshot from the vehicle row (all five source
-- columns are NOT NULL in vehicles) for driver_carpool and
-- nulls all five for rider_split, before the admin/service
-- bypass; on UPDATE it pins all five to OLD. The table itself
-- only caps each snapshot column's length/range, so an
-- admin/service write or a future guard replacement could
-- store a driver trip with a missing/partial snapshot (sonar,
-- lobby and the family-share link then show riders no car to
-- look for) or a rider_split carrying a plate snapshot it
-- never had a car for.
--
-- Fix: one CHECK at exactly the writer forms -- driver_carpool
-- carries all five snapshot fields, rider_split carries none.
-- Existing rows validate (live probe 2026-12-19: 3 trips,
-- 1 driver with full snapshot, 2 splits with none, 0
-- incoherent either way).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_snapshot_coherence;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_snapshot_coherence CHECK (
    (trip_mode = 'driver_carpool'
      AND vehicle_make IS NOT NULL
      AND vehicle_model IS NOT NULL
      AND vehicle_model_year IS NOT NULL
      AND vehicle_color IS NOT NULL
      AND vehicle_plate_number IS NOT NULL)
    OR
    (trip_mode = 'rider_split'
      AND vehicle_make IS NULL
      AND vehicle_model IS NULL
      AND vehicle_model_year IS NULL
      AND vehicle_color IS NULL
      AND vehicle_plate_number IS NULL)
  );
