-- Object-key owner-prefix coherence CHECKs (remy-work
-- 2026-12-19 11:29, fleet PR #1132 held unchanged b5d3a29
-- on money-copy fix, no other open PRs; Gemini skipped per
-- Taha STOP SIGN-IN 2026-12-18 22:02, NO copy/design
-- change; Issues untouched).
--
-- Audit vs code + live probe (2 avatar keys, 5 verification
-- keys, 1 subscription proof key -- all canonical; 0 refund
-- proof keys; 0 vehicle photo keys):
-- Private upload keys are owner-prefixed by construction:
-- src/lib/upload.ts mints avatars/<uid>/avatar-... and
-- verifications/<uid>/<kind>-..., and the guards mirror it
-- (guard_profile_insert_activation / guard_profile_update
-- for avatar_key, guard_verification_insert for
-- s3_object_key, guard_driver_subscription_proof_key for
-- proof_s3_key, guard_driver_subscription_write for the
-- admin-uploaded refund_proof_s3_key under the admin's own
-- verifications/<admin-uid>/refund_proof-... prefix). The
-- tables themselves only cap key length, so an admin/service
-- bypass write or a guard replacement could point a profile,
-- identity document, payment proof or refund proof at
-- another user's private object -- and the referenced-key
-- storage guards would then protect that object from its
-- owner's deletion. vehicles.photo_s3_key has no writer
-- anywhere in src/ (type field only), the same legacy shape
-- as the profile columns pinned in 20261219300000.
--
-- Fix: CHECKs at exactly the writer forms (renumbered
-- 20261219320000 over parallel pr-watch 11:25 legacy-trip
-- 20261219310000, merged mid-run). The refund-proof
-- arm cannot name the driver (the admin uploads it), so it
-- pins the verifications/<uuid>/refund_proof- shape the
-- admin writer mints. A future vehicle-photo flow reopens
-- photo_s3_key with its own migration, deliberately.
-- Coordinator applies to Supabase; merging alone changes nothing.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_avatar_key_owner_prefix;
ALTER TABLE public.user_profiles
  ADD CONSTRAINT chk_profiles_avatar_key_owner_prefix
  CHECK (
    avatar_key IS NULL
    OR (
      starts_with(avatar_key, 'avatars/' || user_id || '/')
      AND char_length(avatar_key)
          > char_length('avatars/' || user_id || '/')
      AND position('..' IN avatar_key) = 0
    )
  );

ALTER TABLE public.verification_submissions
  DROP CONSTRAINT IF EXISTS chk_verif_subs_key_owner_prefix;
ALTER TABLE public.verification_submissions
  ADD CONSTRAINT chk_verif_subs_key_owner_prefix
  CHECK (
    starts_with(s3_object_key, 'verifications/' || user_id || '/')
    AND char_length(s3_object_key)
        > char_length('verifications/' || user_id || '/')
    AND position('..' IN s3_object_key) = 0
  );

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_proof_key_owner_prefix;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_proof_key_owner_prefix
  CHECK (
    proof_s3_key IS NULL
    OR (
      starts_with(
        proof_s3_key,
        'verifications/' || user_id || '/subscription_proof-'
      )
      AND char_length(proof_s3_key) > char_length(
        'verifications/' || user_id || '/subscription_proof-'
      )
      AND position('..' IN proof_s3_key) = 0
    )
  );

ALTER TABLE public.driver_subscriptions
  DROP CONSTRAINT IF EXISTS chk_driver_subs_refund_proof_key_form;
ALTER TABLE public.driver_subscriptions
  ADD CONSTRAINT chk_driver_subs_refund_proof_key_form
  CHECK (
    refund_proof_s3_key IS NULL
    OR (
      refund_proof_s3_key ~ (
        '^verifications/'
        || '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-'
        || '[0-9a-f]{4}-[0-9a-f]{12}/refund_proof-.+'
      )
      AND position('..' IN refund_proof_s3_key) = 0
    )
  );

ALTER TABLE public.vehicles
  DROP CONSTRAINT IF EXISTS chk_vehicles_no_legacy_photo_key;
ALTER TABLE public.vehicles
  ADD CONSTRAINT chk_vehicles_no_legacy_photo_key
  CHECK (photo_s3_key IS NULL);
