-- Invisible-control stripping for member-visible free text
-- (remy-work 2026-12-21 00:29, Gemini API flash-lite
-- GO-WITH-CHANGES, its profile/vehicle-update caveats audited:
-- no profile name edit exists, vehicle insert+update share one
-- payload; NO copy/design change; Issues untouched).
--
-- destination_label already strips bidi/control marks at write
-- with CHECKs behind it (20261220150000), but the other
-- member-visible free-text fields stored trim() only: chat
-- bodies, user_profiles.full_name and vehicles
-- make/model/color/plate_number (copied into trip vehicle
-- snapshots). A bidi override (U+202E) or isolate in a name,
-- plate or chat message visually reverses what other members
-- read -- sender, price and meetup spoofing. The client now
-- runs stripInvisibleControls (src/lib/invisible-controls.ts)
-- at every write; these CHECKs forbid the same set at rest so
-- a direct PostgREST insert cannot store what the client
-- strips. U+200C/U+200D stay legal (Arabic-script names, emoji
-- sequences; neither reorders surrounding text).
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.trip_messages
  DROP CONSTRAINT IF EXISTS chk_messages_body_no_invisible_controls;
ALTER TABLE public.trip_messages
  ADD CONSTRAINT chk_messages_body_no_invisible_controls
  CHECK (
    body !~ E'[\x01-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_full_name_no_invisible_controls;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_full_name_no_invisible_controls
  CHECK (
    full_name !~ E'[\x01-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_no_invisible_controls;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_no_invisible_controls
  CHECK (
    make !~ E'[\x01-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
    AND model !~ E'[\x01-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
    AND color !~ E'[\x01-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
    AND plate_number !~ E'[\x01-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );
