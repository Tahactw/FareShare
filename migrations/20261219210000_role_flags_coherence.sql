-- Role-flags exact-form coherence (pr-watch 2026-12-19 07:55,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- role_flags is the privilege column: 'admin' = ANY(role_flags)
-- is what current_user_is_admin / caller_is_admin and every
-- admin queue check. But its shape lived only in the writers --
-- guard_profile_insert forces ARRAY['student'] on signup,
-- guard_profile_update pins role_flags to OLD for non-admins,
-- and the only other writer anywhere (admin bootstrap /
-- 99_admin_template) sets exactly ARRAY['student','admin'].
-- No code writes any other flag: driver-ness is driver_status,
-- student-ness is student_status.
--
-- The table itself had no CHECK on role_flags at all (every
-- sibling status column has an enum CHECK), so an admin/service
-- write or a future guard replacement could store an empty
-- array, a duplicated flag, a case-typo'd 'Admin' that silently
-- strips admin access from every queue, or an invented flag
-- ('driver', 'superuser') that later code might start trusting
-- without a migration ever defining it.
--
-- Fix: one CHECK at exactly the two writer forms. Promotion to
-- admin stays a plain UPDATE to ARRAY['student','admin'].
-- Existing rows validate (live probe 2026-12-19: {student} x3,
-- {student,admin} x1, nothing else).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_role_flags_coherence;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_role_flags_coherence CHECK (
    role_flags = ARRAY['student']::text[]
    OR role_flags = ARRAY['student', 'admin']::text[]
  );
