-- Revoke share-link concurrency lock (Agent 2, issue #951,
-- 2026-12-18; same class as the safety RPC locks in
-- 20261218340000 / PR #1071).
--
-- 20261218340000 serialized send_trip_sos and
-- create_trip_share_link per (caller, trip), but
-- revoke_trip_share_link (20261218170000) still takes no lock.
-- A revoke racing a parallel create (second tab or direct API;
-- the client busyRef serializes one tab only) can miss the link
-- the create inserts: the revoke UPDATE's statement snapshot does
-- not include the concurrently inserted row, so it revokes only
-- the links committed before it and returns while the new link
-- stays live -- even though the UI then shows the revoked state.
-- That breaks the one-tap revoke guarantee of #951 for exactly
-- the parallel-call threat model 20261218340000 addressed.
--
-- Fix: the same pg_advisory_xact_lock(hashtext(caller),
-- hashtext(trip_id)) at the top of revoke_trip_share_link, after
-- the auth check, so create and revoke for one (caller, trip)
-- serialize and a revoke always sees every link created before
-- it. Body otherwise verbatim from 20261218170000; grants
-- re-asserted. Renumbered 20261218350000 -> 20261218360000
-- by Remy at merge (collision with rate-cap guard locks #1074).

CREATE OR REPLACE FUNCTION public.revoke_trip_share_link(p_trip_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
  v_count INT;
BEGIN
  IF v_caller IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING ERRCODE = '42501';
  END IF;
  -- Serialize against create_trip_share_link rotation per
  -- (caller, trip): a parallel create's inserted link is otherwise
  -- invisible to this UPDATE's snapshot and survives the revoke
  -- (2026-12-18 audit, issue #951).
  PERFORM pg_advisory_xact_lock(hashtext(v_caller), hashtext(p_trip_id::text));
  UPDATE public.trip_share_links
  SET revoked_at = now()
  WHERE trip_id = p_trip_id
    AND created_by = v_caller
    AND revoked_at IS NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count > 0;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_trip_share_link(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_trip_share_link(UUID)
  TO authenticated;
