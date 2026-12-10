-- 2026-12-10 ~10:00 EET — Remy (direct fix on main).
-- PR #17 (merged) makes admin review() set student_status='rejected' on a
-- rejected student-ID submission — but the column CHECK from the init
-- migration allows only ('unverified','pending_review','verified',
-- 'suspended'), so every such rejection would throw a CHECK violation at
-- runtime. Caught by Dash in PR #19's review (the branch was already merged,
-- so the fix lands here, not on the PR branch). driver_status already allows
-- 'rejected' (init migration) — only the student CHECK needs amending.
-- The DO block drops whatever CHECK constraint currently governs
-- student_status (by definition, not by assumed name) and re-adds it with
-- 'rejected' included. No existing rows can violate the new CHECK: it only
-- widens the allowed set. The guard function is untouched (20261210110000
-- already allows rejected -> pending_review re-application).
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.user_profiles'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%student_status%'
  LOOP
    EXECUTE 'ALTER TABLE public.user_profiles DROP CONSTRAINT ' || quote_ident(c.conname);
  END LOOP;

  ALTER TABLE public.user_profiles
    ADD CONSTRAINT user_profiles_student_status_check
    CHECK (student_status IN ('unverified', 'pending_review', 'verified', 'rejected', 'suspended'));
END $$;
