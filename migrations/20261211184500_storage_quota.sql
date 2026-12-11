-- Stop fresh signups from filling the free-tier 1GB bucket with unlimited 15MB uploads.
-- Cap each user at 25 objects and 120MB total in fareshare-uploads; concurrent uploads
-- can overshoot slightly, which is acceptable.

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
    FROM storage.objects
    WHERE bucket_id = 'fareshare-uploads'
      AND (storage.foldername(name))[2] = auth.uid()::text
      AND name <> p_name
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
  AND public.storage_quota_ok(name, metadata)
);