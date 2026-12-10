-- 2026-12-10 ~14:12 EET — Remy — phone no longer required (Taha).
-- «شيل الرقم مش لازم» — onboarding no longer asks for a phone number,
-- so phone_e164 must accept NULL (unique index keeps applying to
-- non-null values).

ALTER TABLE public.user_profiles
  ALTER COLUMN phone_e164 DROP NOT NULL;
