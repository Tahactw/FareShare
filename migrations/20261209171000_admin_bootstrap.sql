-- Bootstrap: Taha (app owner) as admin with verified student + driver status.
INSERT INTO public.user_profiles (
  user_id, campus_id, full_name, university_email, phone_e164, faculty,
  graduation_year, gender, role_flags, student_status, driver_status
)
SELECT
  'S0rdDGFGDfDWdt7FBwdGyG5hR3wHn4AI',
  c.id,
  'Taha Mohamed',
  'taha222869@hu.edu.eg',
  '+201000000000',
  'Engineering',
  2026,
  'unspecified',
  ARRAY['student', 'admin'],
  'verified',
  'verified'
FROM public.campuses c
WHERE c.slug = 'heliopolis-university'
ON CONFLICT (user_id) DO UPDATE SET
  role_flags = ARRAY['student', 'admin'],
  student_status = 'verified',
  driver_status = 'verified';
