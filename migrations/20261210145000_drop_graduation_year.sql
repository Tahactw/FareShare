-- 2026-12-10 ~14:50 EET — Remy — Taha: «شيل سنة التخرج من التطبيق كله
-- ملهاش لازمة». UI/code references already removed; drop the column too.
ALTER TABLE public.user_profiles DROP COLUMN IF EXISTS graduation_year;
