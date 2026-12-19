-- SOS trip coherence (pr-watch 2026-12-19 22:31, fleet PR
-- #1132 held unchanged b5d3a29 on the money-copy fix, no other
-- open PRs; Gemini via API CLI flash-lite after Hydrogen 503,
-- its one-active-host suggestion already shipped in
-- 20261219390000, NO copy/design change; Issues untouched).
--
-- An SOS is by definition in-trip: send_trip_sos is the only
-- writer of category/type 'sos' (the /safety form has no SOS
-- category and guard_safety_report_insert rejects direct SOS
-- rows), it requires trip membership on an active trip, and
-- it always stamps trip_id on both the safety report and the
-- admin notification. But trip_id is nullable on both tables
-- (general reports and account notifications legitimately
-- carry none) and no CHECK ties it to the SOS marker, while
-- the guards return NEW untouched for postgres/service_role
-- -- so a bypass write or guard replacement could store a
-- critical SOS with no trip context for admin triage to act
-- on, or an SOS inbox row that deep-links nowhere near the
-- trip in danger.
--
-- Fix: two CHECKs at exactly the writer form -- 'sos' rows
-- always carry trip_id; every other category/type keeps
-- trip_id optional exactly as today. Existing rows validate
-- (live probe 2026-12-19: 0 reports, 0 SOS notifications
-- without a trip).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_sos_trip;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_sos_trip
  CHECK (category <> 'sos' OR trip_id IS NOT NULL);

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_sos_trip;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_sos_trip
  CHECK (type <> 'sos' OR trip_id IS NOT NULL);
