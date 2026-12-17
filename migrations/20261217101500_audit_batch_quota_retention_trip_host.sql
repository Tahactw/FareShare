-- 2026-12-17 — Remy audit batch (Gemini 3.1 Pro GO-WITH-EDITS x3,
-- logs ~/workspace/logs/fareshare-audit-1015/).
--
-- 1) Storage quota vs retained proofs: storage_quota_ok capped every
--    user at 25 objects / 120MB counting ALL objects, but subscription
--    InstaPay proofs (one retained per month), student ID, licence and
--    registration are referenced by driver_subscriptions.proof_s3_key /
--    verification_submissions.s3_object_key and delete-guarded forever.
--    A paying driver accumulated ~1 retained proof/month + docs +
--    avatar and hit the cap in under two years, then could not upload
--    the next proof at all. Fix: quota counts only UNSETTLED objects.
--    Objects referenced by an admin-decided row (subscription
--    active/expired/cancelled/rejected; verification approved/
--    rejected/expired) are excluded from BOTH count and bytes — the
--    user cannot self-settle a row, so this is not a quota bypass,
--    and audit retention is preserved. Pending / proof_submitted /
--    cancel_requested references and unreferenced orphans still count.
--
-- 2) Non-atomic trip creation: clients inserted the trips row
--    (status='matching', visible in sonar, occupying the creator's
--    one-active slot) and the host/driver trip_participants row as a
--    second request. Tab close / account switch between the two left
--    a hostless matching trip nobody could administer. Fix: AFTER
--    INSERT trigger creates the creator participant atomically in the
--    same transaction for matching trips. SECURITY INVOKER so
--    guard_participant_insert's seat reconcile runs exactly as it did
--    for the client insert (DEFINER would make current_user=postgres
--    and bypass the reconcile). Room-convert RPC inserts 'locked'
--    trips and manages its own participants — untouched. Clients no
--    longer send the second insert.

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

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_proof_key
  ON public.driver_subscriptions (proof_s3_key)
  WHERE proof_s3_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_verification_submissions_object_key
  ON public.verification_submissions (s3_object_key)
  WHERE s3_object_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.trip_host_on_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.trip_participants (
    trip_id, user_id, role, status, seats_reserved, dropoff_label
  ) VALUES (
    NEW.id,
    NEW.creator_id,
    CASE WHEN NEW.trip_mode = 'driver_carpool' THEN 'driver' ELSE 'split_host' END,
    'confirmed',
    CASE
      WHEN NEW.trip_mode = 'driver_carpool' THEN 1
      ELSE LEAST(3, GREATEST(1, NEW.total_seats - NEW.seats_available))
    END,
    NEW.destination_label
  )
  ON CONFLICT (trip_id, user_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trips_host_on_insert ON public.trips;
CREATE TRIGGER trips_host_on_insert
AFTER INSERT ON public.trips
FOR EACH ROW
WHEN (NEW.status = 'matching')
EXECUTE FUNCTION public.trip_host_on_insert();
