-- Subscription proof storage guard (remy-work 2026-12-17, fresh hunt;
-- Gemini 3.1 Pro Q1 TRUE, GO-WITH-EDITS index).
--
-- Gap: the fareshare-uploads storage policies protect keys referenced
-- by verification_submissions (insert/update/delete) and
-- user_profiles.avatar_key (delete) from owner overwrite/delete — the
-- post-approval document-swap guard. The driver subscription InstaPay
-- proof is referenced ONLY by driver_subscriptions.proof_s3_key,
-- which no storage policy checked. The admin decision is pinned to
-- the exact loaded proof_s3_key, but the driver could overwrite the
-- file content in place at that same key (storage upsert runs the
-- UPDATE policy: own folder, not a verification doc -> passes) after
-- the admin opened it, or delete the object while proof_submitted
-- (admin queue opens a broken signed URL) or after activation
-- (reviewed evidence gone for refund disputes).
--
-- Fix: recreate the three policies verbatim plus NOT EXISTS on
-- driver_subscriptions.proof_s3_key, and a partial index so the
-- EXISTS stays cheap. Legitimate flows always upload a fresh
-- timestamped key first, then point the row at it; orphan cleanup
-- deletes only unreferenced keys. supabase/02_storage.sql mirrors
-- this for fresh installs.

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_proof_s3_key
  ON public.driver_subscriptions (proof_s3_key)
  WHERE proof_s3_key IS NOT NULL;

DROP POLICY IF EXISTS fareshare_uploads_insert ON storage.objects;
CREATE POLICY fareshare_uploads_insert ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[1] IN ('verifications','avatars')
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name
  )
  AND public.storage_quota_ok(name, metadata)
);

DROP POLICY IF EXISTS fareshare_uploads_update ON storage.objects;
CREATE POLICY fareshare_uploads_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
)
WITH CHECK (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name
  )
  AND public.storage_quota_ok(name, metadata)
);

DROP POLICY IF EXISTS fareshare_uploads_delete ON storage.objects;
CREATE POLICY fareshare_uploads_delete ON storage.objects
FOR DELETE TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name
  )
);
