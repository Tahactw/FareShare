-- FareShare Supabase Storage — mirrors the S3 presigned-route rules exactly.
-- One private bucket, same key shapes as S3 today:
--   verifications/<userId>/<file>  (owner or admin read; owner write/delete-if-unreferenced)
--   avatars/<userId>/<file>        (any signed-in read; owner write/delete-if-unreferenced)
-- Run AFTER 01_schema_bundle.sql (policies reference public tables).

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'fareshare-uploads', 'fareshare-uploads', false,
  15728640, -- 15 MB
  ARRAY['image/jpeg','image/png','image/webp','image/heic','image/heif','application/pdf']
)
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Helper: is the caller an app admin? (role_flags on own profile)
CREATE OR REPLACE FUNCTION public.caller_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE user_id = auth.uid()::text AND 'admin' = ANY(role_flags)
  );
$$;

-- READ: avatars -> verified students; verifications -> owner or admin.
CREATE POLICY fareshare_uploads_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (
    (storage.foldername(name))[2] = auth.uid()::text
    OR public.caller_is_admin()
    OR (
      (storage.foldername(name))[1] = 'avatars'
      AND EXISTS (
        SELECT 1 FROM public.user_profiles up
        WHERE up.user_id = auth.uid()::text
          AND up.student_status = 'verified'
      )
    )
  )
);

-- INSERT (upload new key): own prefix only, and never a key already
-- referenced by a submission row (post-approval swap guard, ex-upload-url 409).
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
);

-- UPDATE (overwrite): owner only, never a referenced verification doc.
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
);

-- DELETE (orphan cleanup): owner only, fail-closed if referenced
-- (verification_submissions.s3_object_key / user_profiles.avatar_key /
-- driver_subscriptions.proof_s3_key), mirroring /api/delete-object's 409.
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
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name
  )
);

-- Per-user quota (migration 20261211184500; settled-retention exclusion 20261217101500).

CREATE OR REPLACE FUNCTION public.storage_quota_ok(p_name TEXT, p_metadata JSONB)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH other_objects AS (
    SELECT
      count(*) AS other_count,
      COALESCE(
        sum(
          CASE
            WHEN metadata->>'size' ~ '^[0-9]+$'
              THEN (metadata->>'size')::bigint
            ELSE 0::bigint
          END
        ),
        0
      ) AS other_bytes
    FROM storage.objects o
    WHERE o.bucket_id = 'fareshare-uploads'
      AND (storage.foldername(o.name))[2] = auth.uid()::text
      AND o.name <> p_name
      -- Settled retention does not eat the upload quota (see header).
      AND NOT EXISTS (
        SELECT 1 FROM public.driver_subscriptions ds
        WHERE ds.proof_s3_key = o.name
          AND ds.status IN ('active', 'expired', 'cancelled', 'rejected')
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.verification_submissions vs
        WHERE vs.s3_object_key = o.name
          AND vs.status <> 'pending'
      )
  ),
  new_object AS (
    SELECT CASE
      WHEN p_metadata->>'size' ~ '^[0-9]+$'
        THEN (p_metadata->>'size')::bigint
      ELSE 15728640::bigint
    END AS new_size
  )
  SELECT CASE
    WHEN (storage.foldername(p_name))[2] IS DISTINCT FROM auth.uid()::text
      THEN false
    ELSE other_count < 25
      AND other_bytes + new_size <= 120 * 1024 * 1024
  END
  FROM other_objects, new_object;
$$;

REVOKE ALL ON FUNCTION public.storage_quota_ok(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_quota_ok(TEXT, JSONB) TO authenticated;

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
