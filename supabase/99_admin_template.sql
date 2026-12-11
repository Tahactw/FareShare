-- Run ONLY after Taha has registered in the app on Supabase Auth
-- (taha222869@hu.edu.eg) and completed onboarding (profile row exists),
-- OR to create the profile directly. Replace the email if needed.
-- The old Better Auth id 'S0rdDGFGDfDWdt7FBwdGyG5hR3wHn4AI' does NOT carry over.

INSERT INTO public.user_profiles (
  user_id, campus_id, full_name, university_email, phone_e164, faculty,
  gender, role_flags, student_status, driver_status
)
SELECT
  u.id::text, c.id, 'Taha Mohamed', 'taha222869@hu.edu.eg',
  '+201000000000', 'Engineering', 'unspecified',
  ARRAY['student','admin'], 'verified', 'verified'
FROM auth.users u, public.campuses c
WHERE lower(u.email) = 'taha222869@hu.edu.eg'
  AND c.slug = 'heliopolis-university'
ON CONFLICT (user_id) DO UPDATE SET
  role_flags = ARRAY['student','admin'],
  student_status = 'verified',
  driver_status = 'verified';
