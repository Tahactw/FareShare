-- Identity-text trimmed-form CHECKs
-- (pr-watch 2026-12-19 22:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- The trimmed stored form was table-pinned for trip messages,
-- safety notes, settlement disputes, subscription reasons,
-- verification rejection_reason, notifications and campus /
-- meetup reference text (20261219590000), but not for the
-- identity text riders and admin verification rely on:
--   * vehicles make/model/color/plate_number -- the vehicle
--     form trims all four (driver/vehicles payload), and the
--     admin verification queue matches the car row by exact
--     make/model/color/plate equality when approving;
--   * trips vehicle snapshot make/model/color/plate -- copied
--     server-side from that vehicle row and rendered on the
--     driver card / lobby header / family share link;
--   * user_profiles full_name -- onboarding stores the trimmed
--     cleanName, and first-name derivations split on space, so
--     a padded name yields an empty first name;
--   * safety_reports description -- the report form stores the
--     trimmed cleanDescription and send_trip_sos stamps a
--     template with no leading/trailing space.
-- The table only length-capped these (plus the non-blank
-- CHECKs of 20261219330000), and guard_vehicle_write does not
-- trim, so a direct PostgREST own-row write or a
-- postgres/service bypass write could store padded identity
-- text no legitimate writer produces.
--
-- Deliberate exclusions: NULL full_name / snapshot fields stay
-- legal (existing shapes); internal spacing is untouched.
-- Live probe: 1 vehicle, 1 trip snapshot, 4 profiles,
-- 0 safety reports, 0 padded on any shape.
--
-- Fix: pin the trimmed form at the table. Existing rows
-- validate; every legitimate writer already stores these
-- shapes. Coordinator applies to Supabase; merging alone
-- changes nothing.

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_identity_text_trimmed;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_identity_text_trimmed
  CHECK (
    make = btrim(make)
    AND model = btrim(model)
    AND color = btrim(color)
    AND plate_number = btrim(plate_number)
  );

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_snapshot_text_trimmed;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_snapshot_text_trimmed
  CHECK (
    (vehicle_make IS NULL OR vehicle_make = btrim(vehicle_make))
    AND (vehicle_model IS NULL OR vehicle_model = btrim(vehicle_model))
    AND (vehicle_color IS NULL OR vehicle_color = btrim(vehicle_color))
    AND (vehicle_plate_number IS NULL
         OR vehicle_plate_number = btrim(vehicle_plate_number))
  );

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_full_name_trimmed;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_full_name_trimmed
  CHECK (full_name IS NULL OR full_name = btrim(full_name));

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_description_trimmed;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_description_trimmed
  CHECK (description = btrim(description));
