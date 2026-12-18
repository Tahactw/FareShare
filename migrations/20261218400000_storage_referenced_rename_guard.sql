-- Storage referenced-object rename guard (remy-work 2026-12-18
-- 19:29, fresh audit hunt; no open PRs; Gemini web2api upstream
-- 401 known/reported, NO copy/design change; Issues untouched).
--
-- The DELETE policy on storage.objects fail-closes referenced
-- keys (verification_submissions.s3_object_key,
-- driver_subscriptions.proof_s3_key / refund_proof_s3_key,
-- user_profiles.avatar_key), so an owner cannot delete a
-- document/proof/avatar a row still points at. The UPDATE policy
-- does not mirror that on the OLD name: USING checks only bucket
-- + owner folder, and the referenced-key checks sit in WITH
-- CHECK, which evaluates the NEW name. A storage move()/rename
-- (or direct PostgREST UPDATE) of a referenced object to an
-- unreferenced key therefore passes both clauses: the object
-- leaves the key the row records, the submission/proof/avatar
-- reference dangles, and admin evidence is destroyed exactly as
-- if it had been deleted -- then the renamed orphan can be
-- deleted freely. Live-verified 2026-12-18: pg_policies UPDATE
-- qual is bucket+owner only.
--
-- No legitimate client flow updates storage.objects: uploads are
-- upsert:false to unique timestamp keys (src/lib/upload.ts),
-- cleanup is remove(), reads are signed URLs. Renaming an
-- UNREFERENCED own object stays allowed.
--
-- Fix: mirror the DELETE referenced checks into UPDATE USING
-- (old name), and add the missing avatar_key check to WITH
-- CHECK (new name) so an orphan cannot be renamed/overwritten
-- onto the current avatar key either. Quota check unchanged.
-- supabase/02_storage.sql synced (both update-policy copies).
--
-- Coordinator applies to Supabase; merging alone changes nothing.

DROP POLICY IF EXISTS fareshare_uploads_update ON storage.objects;
CREATE POLICY fareshare_uploads_update ON storage.objects
FOR UPDATE TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name
  )
)
WITH CHECK (
  bucket_id = 'fareshare-uploads'
  AND (storage.foldername(name))[2] = auth.uid()::text
  AND NOT EXISTS (
    SELECT 1 FROM public.verification_submissions vs WHERE vs.s3_object_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name
  )
  AND public.storage_quota_ok(name, metadata)
);
