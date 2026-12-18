-- Safety-report admin triage UPDATE grant (remy-work 2026-12-18
-- 23:29, fresh audit hunt, no open PRs; Gemini skipped per Taha
-- STOP SIGN-IN 22:02, NO copy/design change; Issues untouched).
--
-- Live catalog probe (2026-12-18): authenticated has INSERT+SELECT
-- on safety_reports but NO UPDATE privilege at all
-- (has_column_privilege status/resolution_note UPDATE = false),
-- while AdminSafetyReports triages with a direct
-- .update({status, resolution_note}) and both the
-- safety_reports_update_admin RLS policy and
-- guard_safety_report_update exist for exactly that write. Every
-- admin investigate/resolve/dismiss/reopen therefore fails with
-- permission denied before RLS or the guard ever run.
--
-- Least-privilege fix mirroring the trips column-grant precedent:
-- UPDATE only on the two columns the client sets. The guard
-- trigger still stamps reviewed_by/reviewed_at server-side
-- (trigger writes to NEW are not column-privilege checked) and
-- rejects non-admins, immutable-field edits and bad transitions.
-- No data change.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

GRANT UPDATE (status, resolution_note)
  ON public.safety_reports TO authenticated;
