-- 2026-12-10 ~13:48 EET — Remy — meetup points, Arabic only (Taha's list).
-- «نقاط الالتقاء بالعربي بس اكتبهم وهما: الكافتيريا، بوابة 3، بوابة 1،
-- هندسة، صيدلة، بزنس، علاج»
-- Old English points are deactivated (existing trips keep their FK);
-- pickers filter is_active. Locations reuse the campus centre point —
-- these are named gathering spots inside the university, not map pins.

UPDATE public.campus_meetup_points
SET is_active = FALSE
WHERE campus_id = (
  SELECT c.id FROM public.campuses AS c WHERE c.slug = 'heliopolis-university'
);

INSERT INTO public.campus_meetup_points (campus_id, name, landmark_hint, location)
SELECT
  (SELECT c.id FROM public.campuses AS c WHERE c.slug = 'heliopolis-university'),
  v.name,
  '',
  ST_SetSRID(ST_MakePoint(31.3339, 30.1296), 4326)::geography
FROM (
  VALUES
    ('الكافتيريا'),
    ('بوابة 3'),
    ('بوابة 1'),
    ('هندسة'),
    ('صيدلة'),
    ('بزنس'),
    ('علاج')
) AS v(name)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.campus_meetup_points p
  WHERE p.name = v.name
    AND p.campus_id = (
      SELECT c.id FROM public.campuses AS c WHERE c.slug = 'heliopolis-university'
    )
);
