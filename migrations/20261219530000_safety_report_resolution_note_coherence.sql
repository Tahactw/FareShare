-- Safety-report resolution-note coherence CHECK
-- (pr-watch 2026-12-19 19:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe (0 safety_reports): a resolution
-- note is only meaningful once a report has been triaged --
-- guard_safety_report_insert forces resolution_note NULL on
-- every non-admin insert (send_trip_sos likewise), the admin
-- client sends a note only on resolved/dismissed transitions
-- (note.trim() || null, so a stored note is always trimmed and
-- non-blank), and guard_safety_report_update never transitions
-- back to 'open'. But chk_safety_reports_status_coherence
-- (20261219180000) pinned only reviewed_by/reviewed_at on
-- open rows and left resolution_note unconstrained there, and
-- no table CHECK pins the trimmed form -- so an admin/service
-- write or a guard replacement could store an open report
-- already carrying a closure note («ملحوظة القفل» renders in
-- the admin queue whenever a note exists), or a blank/padded
-- note no writer produces.
--
-- Fix: one CHECK at exactly the writer forms -- open carries
-- no resolution note, and any stored note is trimmed and
-- non-blank. Investigating rows may keep a note (reopen from
-- resolved/dismissed does not clear it). Existing rows
-- validate (live probe 2026-12-19: 0 reports).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_resolution_note_coherence;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_resolution_note_coherence
  CHECK (
    (status <> 'open' OR resolution_note IS NULL)
    AND (
      resolution_note IS NULL
      OR (length(btrim(resolution_note)) > 0
        AND resolution_note = btrim(resolution_note))
    )
  );
