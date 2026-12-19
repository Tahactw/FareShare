-- Safety-report status/review coherence (pr-watch 2026-12-19
-- 06:55, fleet PR #1132 held unchanged b5d3a29 on the money-copy
-- fix, no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- A triaged safety report is only meaningful with its review
-- record, but that pairing lived only in the writers:
-- guard_safety_report_insert forces status='open' with
-- reviewed_by / reviewed_at / resolution_note NULL for
-- non-admin inserts (send_trip_sos inserts the same open,
-- unreviewed shape), and guard_safety_report_update stamps
-- reviewed_by + reviewed_at server-side on every admin triage
-- update and requires a non-blank resolution_note before a
-- data_request can be resolved. Transitions never return to
-- 'open' (open -> investigating/resolved/dismissed,
-- investigating -> resolved/dismissed, resolved/dismissed ->
-- investigating on reopen, which re-stamps the reviewer). The
-- table itself only checked the status/category/severity enums,
-- the note/description lengths and reviewed_at >= created_at,
-- so an admin/service write or a future writer replacement
-- could store a resolved/dismissed report with no reviewer on
-- record, an open report carrying a faked review stamp, a
-- reviewer without a stamp (or the reverse), or a resolved
-- data_request with no note recording what was done manually
-- outside the app.
--
-- Fix: one CHECK at exactly the writer forms -- open carries
-- no review record, every triaged status carries reviewer +
-- stamp together, and a resolved data_request carries a
-- non-blank resolution note. resolution_note is otherwise
-- unconstrained: the admin client may attach a note on any
-- triage transition. Existing rows validate (live probe
-- 2026-12-19: 0 safety_reports).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_status_coherence;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_status_coherence CHECK (
    (
      (status = 'open'
        AND reviewed_by IS NULL
        AND reviewed_at IS NULL)
      OR
      (status IN ('investigating', 'resolved', 'dismissed')
        AND reviewed_by IS NOT NULL
        AND reviewed_at IS NOT NULL)
    )
    AND (
      category <> 'data_request'
      OR status <> 'resolved'
      OR (resolution_note IS NOT NULL
        AND length(btrim(resolution_note)) > 0)
    )
  );
