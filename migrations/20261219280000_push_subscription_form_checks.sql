-- Push subscription form CHECKs (pr-watch 2026-12-19 10:25,
-- fleet PR #1132 held unchanged b5d3a29 on money-copy fix, no
-- other open PRs; Gemini skipped per Taha STOP SIGN-IN
-- 2026-12-18 22:02, NO copy/design change; Issues untouched).
--
-- Audit vs code + live probe (1 subscription, endpoint allowed,
-- p256dh 87 chars, auth 22 chars):
-- 1. The push endpoint host allowlist (20261217163000, SSRF:
--    send-push POSTs the encrypted payload + VAPID headers to
--    the stored endpoint) lived only in
--    claim_push_subscription / guard_push_subscription_write,
--    both of which return NEW untouched for postgres/
--    service_role. The table only capped endpoint length, so
--    an admin/service write or a guard replacement could
--    store an arbitrary https endpoint; the Edge Function
--    allowlist filter is defense in depth, not a storage
--    guarantee, and a stored bad row also burns one of the
--    user's 10 subscription slots.
-- 2. Subscription keys had no form at all in the table (only
--    <= 500 length): claim/guard accept empty or garbage
--    p256dh/auth, which send-push then fails to encrypt for
--    on every notification. The browser writer
--    (PushSubscription.toJSON via src/lib/push.ts) always
--    sends base64url keys: p256dh is the uncompressed P-256
--    point (65 bytes = 87 base64url chars) and auth is the
--    >= 16-byte secret (22+ base64url chars).
--
-- Fix: CHECKs at exactly the writer forms. The endpoint arm
-- inlines push_endpoint_allowed's host list so the table
-- guarantee does not depend on that function surviving, and
-- keeps its COALESCE(..., FALSE): without it a non-https
-- endpoint extracts a NULL host and CHECK(NULL) passes
-- (rollback probe caught exactly that on first apply).
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_endpoint_allowed;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_endpoint_allowed
  CHECK (
    char_length(endpoint) <= 2000
    AND COALESCE((
      lower(substring(endpoint FROM '^https://([^/:?#]+)')) IN (
        'fcm.googleapis.com',
        'android.googleapis.com',
        'updates.push.services.mozilla.com',
        'web.push.apple.com'
      )
      OR lower(substring(endpoint FROM '^https://([^/:?#]+)'))
           LIKE '%.notify.windows.com'
    ), FALSE)
  );

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_p256dh_form;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_p256dh_form
  CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$');

ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS chk_push_subscriptions_auth_form;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT chk_push_subscriptions_auth_form
  CHECK (auth ~ '^[A-Za-z0-9_-]{22,64}$');
