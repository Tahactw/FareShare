-- Safety-report form coherence CHECKs (pr-watch 2026-12-19
-- 12:25, fleet PR #1132 held unchanged b5d3a29 on the
-- money-copy fix, no other open PRs; Gemini skipped per Taha
-- STOP SIGN-IN 2026-12-18 22:02, NO copy/design change;
-- Issues untouched).
--
-- Audit vs code + live probe (0 safety_reports): the report
-- FORM lives only in writers/guards -- guard_safety_report_insert
-- pins reported_user_id NULL (no client flow ever names a
-- reported user; send_trip_sos does not set it either), forces
-- data_request severity to 'medium' (no severity UI for data
-- requests), and rejects trimmed descriptions under 10 chars;
-- send_trip_sos stamps category 'sos' with severity 'critical'
-- and a long generated description; guard_safety_report_update
-- makes category/severity/description/reported_user_id
-- immutable. The table only checks the category/severity
-- enums and description length cap, and both guards return
-- NEW untouched for postgres/service_role -- so an
-- admin/service write or a guard replacement could frame a
-- student as the reported party in the admin queue, file a
-- critical data_request or a low-severity SOS to skew triage,
-- or store an empty report nobody can act on.
--
-- Fix: CHECKs at exactly the writer forms. Existing rows
-- validate; every legitimate write path already stores this
-- shape.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_reported_user_null;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_reported_user_null
  CHECK (reported_user_id IS NULL);

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_category_severity;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_category_severity
  CHECK (
    (category <> 'sos' OR severity = 'critical')
    AND (category <> 'data_request' OR severity = 'medium')
  );

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_description_min;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_description_min
  CHECK (char_length(btrim(description)) >= 10);
