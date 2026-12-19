-- University-email canonical-form CHECK (remy-work 2026-12-19 08:29,
-- fleet PR #1132 held unchanged b5d3a29 on the money-copy fix,
-- no other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- university_email is the activation identity: a university-email
-- account auto-activates, and the admin queue shows this address
-- as the student's proof. Its shape lived only in the writers --
-- guard_profile_university_email rejects anything
-- is_university_email() refuses (exact @hu.edu.eg domain, no
-- spaces, one @) and stores lower(trim(...)), onboarding sends
-- trim().toLowerCase(), and the admin bootstrap copies the auth
-- email. The column itself is nullable with a case-sensitive
-- UNIQUE and no CHECK at all (every sibling identity column --
-- phone_e164, role_flags, refund_instapay -- now has a format
-- CHECK), so an admin/service write or a future guard
-- replacement could store a Gmail address that never went
-- through university activation, a NULL identity, or an
-- upper-case/whitespace twin that defeats the UNIQUE and splits
-- one student into two profiles.
--
-- Fix: one CHECK at exactly the stored writer form -- present,
-- lower-case, trimmed, exact hu.edu.eg domain. Existing rows
-- validate (live probe 2026-12-19: 4/4 canonical, max length 21).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_university_email_canonical;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_university_email_canonical CHECK (
    university_email IS NOT NULL
    AND university_email = lower(trim(university_email))
    AND university_email ~ '^[^@[:space:]]+@hu\.edu\.eg$'
  );
