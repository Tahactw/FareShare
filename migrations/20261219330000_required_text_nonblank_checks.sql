-- Required-text non-blank CHECKs (pr-watch 2026-12-19 11:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Audit vs code + live probe (1 vehicle, 4 profiles, 3 trips,
-- 3 intents -- 0 blank anywhere): the identity/destination
-- text riders and admin verification rely on is required and
-- trimmed by every client writer (vehicles page rejects and
-- trims blank make/model/color/plate before insert/update;
-- onboarding requires name + faculty; trip/intent publish
-- stores a selected corridor label), and the tables cap each
-- column's length -- but nothing at the table level stops a
-- direct PostgREST write or an admin/service bypass from
-- storing '' or whitespace-only text. A blank plate/make on a
-- verified car, a blank destination on sonar, or a blank
-- full_name/faculty breaks the trust surfaces that render
-- them (driver card, lobby vehicle header, admin queues,
-- seat initials) while passing every existing CHECK.
-- trip_messages/notifications bodies and reference-data names
-- already carry this exact btrim form (20261219250000,
-- 20261219260000); these columns were the remaining gap.
-- The trip vehicle snapshot text (copied from the vehicle by
-- guard_trip_write, coherence-pinned in 20261219150000) gets
-- the same non-blank form whenever present.
--
-- Fix: CHECKs at exactly the writer forms. Existing rows
-- validate; every legitimate write path already stores
-- trimmed non-blank text.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_identity_text_nonblank;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_identity_text_nonblank
  CHECK (
    btrim(make) <> ''
    AND btrim(model) <> ''
    AND btrim(color) <> ''
    AND btrim(plate_number) <> ''
  );

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_identity_text_nonblank;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_identity_text_nonblank
  CHECK (
    btrim(full_name) <> ''
    AND btrim(faculty) <> ''
  );

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_destination_nonblank;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_nonblank
  CHECK (btrim(destination_label) <> '');

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_snapshot_text_nonblank;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_snapshot_text_nonblank
  CHECK (
    (vehicle_make IS NULL OR btrim(vehicle_make) <> '')
    AND (vehicle_model IS NULL OR btrim(vehicle_model) <> '')
    AND (vehicle_color IS NULL OR btrim(vehicle_color) <> '')
    AND (vehicle_plate_number IS NULL
         OR btrim(vehicle_plate_number) <> '')
  );

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_destination_nonblank;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_nonblank
  CHECK (btrim(destination_label) <> '');
