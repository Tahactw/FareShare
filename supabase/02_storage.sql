-- FareShare Supabase Storage — mirrors the S3 presigned-route rules exactly.
-- One private bucket, same key shapes as S3 today:
--   verifications/<userId>/<file>  (owner or admin read; owner write/delete-if-unreferenced)
--   avatars/<userId>/<file>        (owner/admin/entitled trip member read only,
--                                   no enumeration; owner write/delete-if-unreferenced)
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

-- Avatar entitlement (issue #949; canonical definition also in
-- migrations/20261218020000_rpc_oracle_hardening.sql, which the bundle
-- already ran — re-created identically here so this file stands alone).
-- Storage has no list-vs-read policy split, so the SELECT policy
-- itself requires entitlement: listing returns only photos the caller
-- may see (shared trip with the owner, or a pre-join visible matching
-- trip, mirroring get_trip_members; current avatar_key only).
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.can_read_avatar(p_object_name TEXT)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH caller AS (
    SELECT up.user_id, up.gender
    FROM public.user_profiles up
    WHERE up.user_id = public.current_auth_user_id()
      AND up.student_status = 'verified'
      AND (up.restricted_until IS NULL OR up.restricted_until <= now())
  ), owner AS (
    SELECT up.user_id
    FROM public.user_profiles up
    WHERE up.avatar_key = p_object_name
      AND (storage.foldername(p_object_name))[1] = 'avatars'
      AND (storage.foldername(p_object_name))[2] = up.user_id
  )
  SELECT EXISTS (SELECT 1 FROM caller)
     AND EXISTS (SELECT 1 FROM owner)
     AND EXISTS (
       SELECT 1
       FROM public.trips t
       JOIN public.trip_participants op
         ON op.trip_id = t.id
        AND op.user_id = (SELECT user_id FROM owner)
        AND op.status <> 'cancelled'
       WHERE
         -- Already sharing a trip with the owner (lobby/summary),
         -- whatever the trip status.
         (
           t.creator_id = (SELECT user_id FROM caller)
           OR EXISTS (
             SELECT 1 FROM public.trip_participants cp
             WHERE cp.trip_id = t.id
               AND cp.user_id = (SELECT user_id FROM caller)
               AND cp.status <> 'cancelled'
           )
         )
         -- Or pre-join: a visible matching trip the caller could
         -- join, mirroring get_trip_members exactly (gender policy
         -- admits caller, no block with creator or any participant).
         OR (
           t.status = 'matching'
           AND t.seats_available > 0
           AND t.departure_window_end > now()
           AND (
             t.gender_policy = 'any'
             OR (t.gender_policy = 'female_only'
                 AND (SELECT gender FROM caller) = 'female')
             OR (t.gender_policy = 'male_only'
                 AND (SELECT gender FROM caller) = 'male')
           )
           AND NOT EXISTS (
             SELECT 1 FROM public.user_blocks b
             WHERE (b.blocker_id = (SELECT user_id FROM caller)
                    AND (b.blocked_id = t.creator_id
                         OR b.blocked_id IN (
                              SELECT user_id FROM public.trip_participants
                              WHERE trip_id = t.id AND status <> 'cancelled')))
                OR (b.blocked_id = (SELECT user_id FROM caller)
                    AND (b.blocker_id = t.creator_id
                         OR b.blocker_id IN (
                              SELECT user_id FROM public.trip_participants
                              WHERE trip_id = t.id AND status <> 'cancelled')))
           )
         )
     );
$$;

REVOKE ALL ON FUNCTION private.can_read_avatar(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_read_avatar(TEXT)
  TO authenticated, service_role;

-- READ: own folder, admin, or an entitled avatar reader (above).
-- Verifications stay owner-or-admin only.
DROP POLICY IF EXISTS fareshare_uploads_select ON storage.objects;
CREATE POLICY fareshare_uploads_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (
    (storage.foldername(name))[2] = auth.uid()::text
    OR public.caller_is_admin()
    OR private.can_read_avatar(name)
    OR EXISTS (
      SELECT 1 FROM public.driver_subscriptions ds
      WHERE ds.refund_proof_s3_key = name
        AND ds.user_id = auth.uid()::text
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
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
);

-- UPDATE (overwrite/rename): owner only, never a referenced object.
-- Referenced checks run on BOTH names (20261218390000): USING is the
-- old name, WITH CHECK the new one -- checking only the new name let
-- a move() rename a referenced doc/proof/avatar away from its row.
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
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
  AND NOT EXISTS (
    SELECT 1 FROM public.user_profiles up WHERE up.avatar_key = name
  )
);

-- Per-user quota (migration 20261211184500; settled-retention exclusion 20261217101500;
-- per-user advisory lock 20261218380000 so parallel uploads cannot bypass the caps).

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
    SELECT 1 FROM public.driver_subscriptions ds WHERE ds.proof_s3_key = name OR ds.refund_proof_s3_key = name
  )
  AND public.storage_quota_ok(name, metadata)
);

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
