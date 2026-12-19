-- Profile rating avg/count coherence CHECK
-- (remy-work 2026-12-19 20:29, fleet PR #1132 held unchanged
-- b5d3a29 on the money-copy fix, no other open PRs; Gemini
-- skipped per Taha STOP SIGN-IN 2026-12-18 22:02, NO
-- copy/design change; Issues untouched).
--
-- rating_avg/rating_count are a server-maintained pair with
-- exactly two legitimate shapes, held only by writer bodies:
--   * guard_profile_insert_activation forces 5.00/0 (the
--     unrated default; the driver trust card hides the average
--     while rating_count = 0 so a new driver never shows a
--     fake 5.0), and guard_profile_update pins both columns
--     to OLD for non-admin self-updates.
--   * recompute_profile_rating (AFTER INSERT on trip_ratings)
--     sets rating_avg = ROUND(AVG(stars), 2) with stars
--     CHECKed 1..5, and rating_count = COUNT(*) -- so a
--     counted average always sits in 1..5, never below 1.
-- 20261219070000 pinned each column's range separately
-- (avg 0..5, count >= 0) but not the pairing: an admin/
-- service bypass write (both guards return NEW untouched
-- there) or a future guard edit could store count = 0 with
-- avg 0.00 -- matching scores read rating_avg/5 directly,
-- so an unrated creator would rank as zero-rated -- or
-- count > 0 with avg 0.50, a value no set of 1..5 stars can
-- average to, which the trust card would render as real.
-- Live probe: 4 profiles, all count = 0 / avg = 5.00,
-- 0 incoherent, 0 trip_ratings.
--
-- Fix: pin the pairing at the table. Existing rows
-- validate; every legitimate writer already stores one of
-- the two shapes.
-- Coordinator applies to Supabase; merging alone changes
-- nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_rating_coherence;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_rating_coherence
  CHECK (
    (rating_count = 0 AND rating_avg = 5.00)
    OR (rating_count > 0 AND rating_avg BETWEEN 1 AND 5)
  );
