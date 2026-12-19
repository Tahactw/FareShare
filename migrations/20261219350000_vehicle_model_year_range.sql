-- Vehicle model-year range CHECKs (remy-work 2026-12-19 12:29,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix, no
-- other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- The vehicle form only accepts a model year from 1980 through
-- next year's model (src/app/driver/vehicles/page.tsx:
-- modelYear < 1980 || modelYear > currentYear + 1 is rejected),
-- and the trip vehicle snapshot is server-copied from that row.
-- The table CHECKs are far looser (1960..2100, from the numeric
-- payload caps), so a direct PostgREST write or an admin/service
-- bypass could store a 2100 (or 1960) "car" that the driver card,
-- lobby header and admin verification queue then render as the
-- verified vehicle's year.
--
-- Fix: tighten both CHECKs to exactly the writer form. The
-- upper bound reads the Africa/Cairo year so it matches the
-- Egyptian client's currentYear + 1 across the New Year boundary
-- (a UTC bound would reject a legitimate next-year model for the
-- first hours of Jan 1 Cairo time). Live probe 2026-12-19:
-- 1 vehicle (2026), 1 trip snapshot, 0 violations.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_model_year;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_model_year
  CHECK (
    model_year >= 1980
    AND model_year
      <= EXTRACT(YEAR FROM now() AT TIME ZONE 'Africa/Cairo')::int + 1
  );

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_model_year;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_model_year
  CHECK (
    vehicle_model_year IS NULL
    OR (
      vehicle_model_year >= 1980
      AND vehicle_model_year
        <= EXTRACT(YEAR FROM now() AT TIME ZONE 'Africa/Cairo')::int + 1
    )
  );
