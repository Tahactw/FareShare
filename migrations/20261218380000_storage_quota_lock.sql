-- Storage quota concurrency lock (pr-watch 2026-12-18 18:55,
-- NEXT QUEUE from remy-work 18:29; no open PRs; Gemini web2api
-- upstream 401 known/reported, NO copy/design change; Issues
-- untouched).
--
-- Same class as the 17:55/18:29 quota locks, in the storage RLS
-- policy this time: storage_quota_ok (20261211184500, retention
-- exclusion 20261217101500) counts/sums the caller's existing
-- objects and the INSERT/UPDATE policies on storage.objects
-- admit the upload when other_count < 25 and total <= 120MB.
-- It is a STABLE SQL function with no lock (live-verified
-- 2026-12-18: provolatile='s', no advisory lock in the def), so
-- parallel uploads each count only committed objects and a
-- burst blows past both the 25-object and 120MB per-user caps
-- on the free-tier bucket.
--
-- Fix: same body as plpgsql, taking a per-user
-- pg_advisory_xact_lock before the count. The lock is held to
-- the end of the upload transaction, so a parallel upload for
-- the same user waits in its policy check and its count (a new
-- statement, fresh READ COMMITTED snapshot) then sees the
-- first upload committed. Folder-mismatch still returns false
-- before any lock. Quota numbers and the settled-retention
-- exclusion are unchanged.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.storage_quota_ok(p_name TEXT, p_metadata JSONB)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (storage.foldername(p_name))[2] IS DISTINCT FROM auth.uid()::text THEN
    RETURN false;
  END IF;
  -- Serialize quota counting per user (20261218380000): parallel
  -- uploads wait here until the earlier upload transaction ends,
  -- then count it.
  PERFORM pg_advisory_xact_lock(
    hashtext('fareshare_storage_quota:' || auth.uid()::text));
  RETURN (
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
        -- Settled retention does not eat the upload quota.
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
    SELECT other_count < 25
      AND other_bytes + new_size <= 120 * 1024 * 1024
    FROM other_objects, new_object
  );
END;
$$;

REVOKE ALL ON FUNCTION public.storage_quota_ok(TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.storage_quota_ok(TEXT, JSONB) TO authenticated;
