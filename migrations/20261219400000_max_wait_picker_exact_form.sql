-- Max-wait picker exact-form coherence
-- (remy-work 2026-12-19 14:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- Audit vs code + live probe: the only max-wait writer is the
-- commute/new segmented picker, which offers exactly
-- {5,10,15,20,30} minutes; draft restore rounds to a multiple
-- of 5 clamped 5..30, matches copies the intent value, and
-- guards pin max_wait_minutes to OLD on update. But the table
-- CHECKs only allow the 5..30 range, so a direct PostgREST or
-- bypass write could store 7/12/25 -- a wait no picker can
-- produce, which departure-window end, join countdown and
-- expiry math would then honour. Live probe 2026-12-19:
-- 3 trips (values 15,30) + 3 intents, 0 outside the picker set.
--
-- Fix: tighten both CHECKs to exactly the writer form.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_max_wait_picker;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_max_wait_picker
  CHECK (max_wait_minutes IN (5, 10, 15, 20, 30));

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_max_wait;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_max_wait
  CHECK (max_wait_minutes IN (5, 10, 15, 20, 30));
