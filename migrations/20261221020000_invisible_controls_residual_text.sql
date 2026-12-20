-- Invisible-control stripping for residual free text
-- (pr-watch 2026-12-21 00:55, Gemini API flash-lite
-- GO-WITH-CHANGES; its bidi-legitimacy caveat audited against
-- #1493: explicit overrides/isolates are the spoof vector and
-- Arabic renders via the bidi algorithm without them, same
-- policy as chat/names; NO copy/design change; Issues untouched).
--
-- #1493 (20261221010000) covered chat bodies, full_name and
-- vehicle fields, but the remaining free text shown to another
-- person still stored trim() only: safety_reports.description
-- (reporter -> admin queue), safety_reports.resolution_note
-- (admin -> admin queue), settlements.dispute_reason (party ->
-- other party), verification_submissions.rejection_reason and
-- driver_subscriptions.rejection_reason (admin -> user, also
-- copied into notifications). A bidi override in any of them
-- visually reverses what the reader sees. The client now runs
-- stripInvisibleControlsMultiline at every write; these CHECKs
-- forbid the same set at rest. Tab/LF/CR stay legal (textarea
-- fields are legitimately multiline), as do U+200C/U+200D.
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_no_invisible_controls;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_no_invisible_controls
  CHECK (
    description !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
    AND (resolution_note IS NULL OR resolution_note !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]')
  );

ALTER TABLE public.settlements
  DROP CONSTRAINT IF EXISTS chk_settlements_dispute_no_invisible_controls;
ALTER TABLE public.settlements
  ADD CONSTRAINT chk_settlements_dispute_no_invisible_controls
  CHECK (
    dispute_reason IS NULL
    OR dispute_reason !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );

ALTER TABLE public.verification_submissions
  DROP CONSTRAINT IF EXISTS chk_verif_subs_rejection_no_invisible_controls;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_rejection_no_invisible_controls
  CHECK (
    rejection_reason IS NULL
    OR rejection_reason !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_rejection_no_invisible_controls;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_rejection_no_invisible_controls
  CHECK (
    rejection_reason IS NULL
    OR rejection_reason !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );
