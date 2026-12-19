-- Remaining trimmed-text + campus reference exact-form CHECKs
-- (pr-watch 2026-12-19 21:25, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- The trimmed stored form is pinned at the table for trip
-- messages, safety resolution notes, settlement dispute
-- reasons and subscription rejection reasons, but four
-- rendered text surfaces still only had non-blank/length
-- CHECKs: verification rejection_reason (admin client trims
-- before both the RPC and the direct update, and the user
-- reads it as the reason to act on), notification title/body
-- (notify_push templates, rendered in the inbox), and the
-- seed-only reference rows -- campus name and meetup
-- name/landmark_hint, rendered on trip cards. A bypass write
-- could store padded text none of those writers produce.
-- Campus timezone and allowed_email_domains elements had no
-- form CHECK at all: the seed stores 'Africa/Cairo' and
-- ARRAY['hu.edu.eg'], and a blank/uppercase/@-carrying domain
-- element or a free-text timezone is reference data no lookup
-- or activation match would ever recognise.
--
-- Fix: pin exactly the writer/seed forms. Empty landmark_hint
-- stays legal (active points use it). Live probe: 1 campus,
-- 10 meetup points, 4 notifications, 0 padded/incoherent.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.verification_submissions
  DROP CONSTRAINT IF EXISTS chk_verif_subs_rejection_reason_trimmed;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_rejection_reason_trimmed
  CHECK (rejection_reason IS NULL
    OR rejection_reason = btrim(rejection_reason));

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_text_trimmed;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_text_trimmed
  CHECK (title = btrim(title) AND body = btrim(body));

ALTER TABLE public.campuses
  DROP CONSTRAINT IF EXISTS chk_campuses_reference_exact;
ALTER TABLE public.campuses
  ADD CONSTRAINT chk_campuses_reference_exact
  CHECK (
    name = btrim(name)
    AND char_length(timezone) <= 64
    AND timezone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z][A-Za-z0-9_+-]*)+$'
    AND cardinality(allowed_email_domains)
      = cardinality(array_remove(allowed_email_domains, NULL))
    AND array_to_string(allowed_email_domains, ',')
      ~ '^[a-z0-9]+([.-][a-z0-9]+)+(,[a-z0-9]+([.-][a-z0-9]+)+)*$'
  );

ALTER TABLE public.campus_meetup_points
  DROP CONSTRAINT IF EXISTS chk_meetup_points_text_trimmed;
ALTER TABLE public.campus_meetup_points
  ADD CONSTRAINT chk_meetup_points_text_trimmed
  CHECK (name = btrim(name)
    AND landmark_hint = btrim(landmark_hint));
