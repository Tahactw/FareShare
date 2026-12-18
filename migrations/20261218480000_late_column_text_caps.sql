-- Late-column text caps (pr-watch 2026-12-18 22:25, fresh audit
-- hunt, no open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Columns added after the 2026-12-11 text-cap migrations
-- (20261211213500) and the driver-table caps (20261215190000)
-- never got length CHECKs, even where a guard already enforces
-- the same bound on one write path:
--
--   * driver_subscriptions.refund_reference (20261218150000):
--     guard_driver_subscription_write rejects > 64 chars on the
--     admin refund-close path, but the column itself is
--     unbounded TEXT.
--   * driver_subscriptions.refund_proof_s3_key (20261218150000):
--     the guard prefix-checks the key but never caps its length;
--     every other object key in the schema is capped at 512
--     (proof_s3_key, s3_object_key, photo_s3_key, avatar_key).
--   * safety_reports.resolution_note (20261217140000):
--     guard_safety_report_update rejects > 1000 chars, column
--     unbounded.
--   * trips vehicle snapshot (20261217030000): vehicle_make /
--     vehicle_model / vehicle_color / vehicle_plate_number /
--     vehicle_model_year are server-copied from vehicles, whose
--     source columns are capped at 60/60/60/30 and year
--     1960-2100, but the snapshot columns carry no caps.
--
-- Fix: CHECK constraints at exactly the guard/source bounds,
-- same DROP/ADD pattern as 20261218440000/20261218470000. NULL
-- stays allowed everywhere (all columns are nullable).
-- Live-verified 2026-12-18 before writing: no such constraints
-- exist, live max lengths refund key/reference/note = 0 (no
-- rows carry them yet), snapshot max make/model 7, color 3,
-- plate 9, year 2026 -- existing rows validate.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_reference_len;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_reference_len
  CHECK (refund_reference IS NULL OR char_length(refund_reference) <= 64);

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_proof_key_len;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_proof_key_len
  CHECK (refund_proof_s3_key IS NULL
         OR char_length(refund_proof_s3_key) <= 512);

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_resolution_note_len;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_resolution_note_len
  CHECK (resolution_note IS NULL OR char_length(resolution_note) <= 1000);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_make_len;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_make_len
  CHECK (vehicle_make IS NULL OR char_length(vehicle_make) <= 60);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_model_len;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_model_len
  CHECK (vehicle_model IS NULL OR char_length(vehicle_model) <= 60);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_color_len;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_color_len
  CHECK (vehicle_color IS NULL OR char_length(vehicle_color) <= 60);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_plate_len;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_plate_len
  CHECK (vehicle_plate_number IS NULL
         OR char_length(vehicle_plate_number) <= 30);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_vehicle_model_year;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_vehicle_model_year
  CHECK (vehicle_model_year IS NULL
         OR vehicle_model_year BETWEEN 1960 AND 2100);
