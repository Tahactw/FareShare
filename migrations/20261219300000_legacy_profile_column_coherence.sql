-- Legacy profile-column coherence CHECKs (pr-watch
-- 2026-12-19 10:55, fleet PR #1132 held unchanged b5d3a29
-- on money-copy fix, no other open PRs; Gemini skipped per
-- Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design
-- change; Issues untouched).
--
-- Audit vs code + live probe (4 profiles: 0 phone_verified,
-- 0 instapay_handle, 0 wallet_phone, 0 push_subscription;
-- live guard defs carry no instapay/wallet pin):
-- 1. user_profiles.phone_verified: there is no phone
--    verification flow (phone is optional/private);
--    guard_profile_insert_activation forces FALSE and
--    guard_profile_update pins OLD, and nothing in src/ or
--    migrations/ ever sets TRUE. The table still accepts
--    TRUE, so an admin/service bypass write or a guard
--    replacement could mark a phone verified that never
--    was.
-- 2. user_profiles.instapay_handle / wallet_phone: legacy
--    payout destinations from before Taha's cash-only
--    decision (2026-12-10; misleading wallet/InstaPay
--    payout UI removed 2026-12-15). Nothing in src/ writes
--    them (only a summary mock + type fields remain) and
--    neither profile guard pins them, so a direct PostgREST
--    profile insert/PATCH can still store payout handles
--    the app must never present as a way to pay a fare --
--    the exact misleading-money claim cash-only removed,
--    one layer below the settlements cash-only CHECK
--    (20261219290000).
-- 3. user_profiles.push_subscription: legacy JSONB column
--    superseded by public.push_subscriptions; insert guard
--    pins NULL, update guard pins OLD, nothing reads or
--    writes it. Only a size cap exists at the table, so a
--    bypass write could resurrect a stale subscription
--    blob in the profile row.
--
-- Fix: CHECKs at exactly the writer forms (all four values
-- are constant across every live writer). A future phone
-- verification or payout flow reopens its column with its
-- own migration, deliberately.
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_phone_not_verified;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_phone_not_verified
  CHECK (phone_verified = FALSE);

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_no_payout_handles;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_no_payout_handles
  CHECK (instapay_handle IS NULL AND wallet_phone IS NULL);

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_no_legacy_push;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_no_legacy_push
  CHECK (push_subscription IS NULL);
