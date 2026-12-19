-- Faculty exact-form CHECK (pr-watch 2026-12-19 12:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix, no
-- other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Taha (2026-12-10): HU faculties are exactly five -- no
-- dentistry, no computers, no "other" (onboarding FACULTIES,
-- profile edit select, both the same five stored values).
-- Faculty is rendered on the driver trust card, lobby, summary
-- and admin queues, and sonar matching ranks same-faculty
-- creators first, but the table only capped its length and
-- required non-blank, so a direct PostgREST write or an
-- admin/service bypass could store an invented faculty
-- ("كلية الحاسبات", "Engineering", a typo) that no picker can
-- produce and that silently breaks same-faculty matching.
--
-- Fix: CHECK at exactly the writer form. The fresh-project
-- admin template and the DB test helpers wrote the legacy
-- 'Engineering' value; they now write the canonical stored
-- form. Live probe 2026-12-19: 4 profiles, faculty in
-- {هندسة x3, صيدلة x1}, 0 violations.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_faculty_exact;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_faculty_exact
  CHECK (faculty IN ('هندسة', 'صيدلة', 'علاج', 'بزنس', 'زراعة'));
