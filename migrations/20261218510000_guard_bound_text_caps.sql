-- Guard-bound text caps (pr-watch 2026-12-18 23:25, fresh audit
-- hunt, no open PRs; Gemini skipped per Taha STOP SIGN-IN 22:02,
-- NO copy/design change; Issues untouched).
--
-- Live catalog probe (2026-12-18): after 20261218470000 /
-- 20261218480000, four user-writable text columns are bounded
-- only inside guard functions, with no CHECK constraint, so any
-- guard bypass / future guard edit silently reopens unbounded
-- storage (same defense-in-depth class as the late-column caps):
--   push_subscriptions.endpoint  push_endpoint_allowed <= 2000
--   push_subscriptions.p256dh    guard_push_subscription_write
--                                <= 500
--   push_subscriptions.auth      guard_push_subscription_write
--                                <= 500
--   safety_reports.description   guard_safety_report_insert
--                                <= 2000
-- CHECKs at exactly those bounds. Live maxes: endpoint 234,
-- keys 87, description 0 rows over — existing rows validate.
-- Columns are NOT NULL in practice; NULL stays allowed in the
-- CHECK so the constraint never becomes the nullability gate.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_endpoint_len;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_endpoint_len
  CHECK (endpoint IS NULL OR char_length(endpoint) <= 2000);

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_p256dh_len;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_p256dh_len
  CHECK (p256dh IS NULL OR char_length(p256dh) <= 500);

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_auth_len;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_auth_len
  CHECK (auth IS NULL OR char_length(auth) <= 500);

ALTER TABLE public.safety_reports
  DROP CONSTRAINT IF EXISTS chk_safety_reports_description_len;
ALTER TABLE public.safety_reports
  ADD CONSTRAINT chk_safety_reports_description_len
  CHECK (description IS NULL OR char_length(description) <= 2000);
