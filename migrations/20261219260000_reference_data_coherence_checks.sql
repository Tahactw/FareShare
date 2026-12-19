-- Reference-data + one-car flag coherence CHECKs (remy-work
-- 2026-12-19 09:29, fleet PR #1132 held unchanged b5d3a29 on
-- money-copy fix, no other open PRs; Gemini skipped per Taha
-- STOP SIGN-IN 2026-12-18 22:02, NO copy/design change; Issues
-- untouched).
--
-- Audit vs code + live probe:
-- 1. vehicles.is_default: one car per driver (Taha 2026-12-10),
--    guard_vehicle_write forces NEW.is_default := TRUE for every
--    non-admin write and the column comment says "always TRUE
--    now", but the guard returns NEW untouched for admin/service
--    writes and the table has no CHECK. Live probe: the only
--    vehicle row (verified) carries is_default = FALSE, stored
--    through that bypass. Backfill it to the writer form, then
--    pin it at the table.
-- 2. campuses: seed/admin-only reference data (INSERT/UPDATE/
--    DELETE revoked from anon+authenticated), but nothing stops
--    an admin/service write storing an empty
--    allowed_email_domains array (university-email activation
--    then matches nobody), a slug outside the lowercase-hyphen
--    form every lookup uses ('heliopolis-university'), or an
--    unbounded name. Live: 1 campus, 0 violations.
-- 3. campus_meetup_points: same seed/admin-only surface; name is
--    rendered on every trip card and landmark_hint beside it,
--    both unbounded and name may be blank. Live: 10 points,
--    name max 25 chars, hint max 27 (empty hint is legitimate
--    on the 7 active points, so no non-blank rule on the hint).
--
-- Fix: backfill + CHECKs at exactly the writer/seed forms.
-- Coordinator applies to Supabase; merging alone changes nothing.

UPDATE public.vehicles SET is_default = TRUE WHERE NOT is_default;

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_is_default_true;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_is_default_true
  CHECK (is_default);

ALTER TABLE public.campuses
  DROP CONSTRAINT IF EXISTS chk_campuses_email_domains_nonempty;
ALTER TABLE public.campuses
  ADD CONSTRAINT chk_campuses_email_domains_nonempty
  CHECK (cardinality(allowed_email_domains) >= 1);

ALTER TABLE public.campuses
  DROP CONSTRAINT IF EXISTS chk_campuses_slug_format;
ALTER TABLE public.campuses
  ADD CONSTRAINT chk_campuses_slug_format
  CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$');

ALTER TABLE public.campuses
  DROP CONSTRAINT IF EXISTS chk_campuses_name_len;
ALTER TABLE public.campuses
  ADD CONSTRAINT chk_campuses_name_len
  CHECK (btrim(name) <> '' AND char_length(name) <= 120);

ALTER TABLE public.campus_meetup_points
  DROP CONSTRAINT IF EXISTS chk_meetup_points_name_len;
ALTER TABLE public.campus_meetup_points
  ADD CONSTRAINT chk_meetup_points_name_len
  CHECK (btrim(name) <> '' AND char_length(name) <= 120);

ALTER TABLE public.campus_meetup_points
  DROP CONSTRAINT IF EXISTS chk_meetup_points_hint_len;
ALTER TABLE public.campus_meetup_points
  ADD CONSTRAINT chk_meetup_points_hint_len
  CHECK (char_length(landmark_hint) <= 300);
