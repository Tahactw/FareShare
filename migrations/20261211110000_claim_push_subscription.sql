-- Push endpoint claim RPC (2026-12-11, remy-work privacy audit).
--
-- Problem: push_subscriptions RLS is own-only (FOR ALL USING
-- auth.uid()::text = user_id), so the client's upsert onConflict
-- endpoint can NEVER move an endpoint from account A to account B on
-- a shared browser — the ON CONFLICT DO UPDATE path fails RLS on A's
-- row. Combined with sign-out never deleting the row, a device kept
-- receiving the previous account's pushes indefinitely.
--
-- Fix: SECURITY DEFINER claim that reassigns the endpoint to the
-- caller. Knowing endpoint+p256dh+auth is the capability (those
-- secrets live only in the owning browser), so claiming an endpoint
-- you can present the keys for is safe. Returns false (no exception)
-- when there is no session or no user_profiles row yet (FK target),
-- so the client can treat it as "not saved" without error handling.

CREATE OR REPLACE FUNCTION public.claim_push_subscription(
  p_endpoint TEXT,
  p_p256dh TEXT,
  p_auth TEXT,
  p_user_agent TEXT
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
BEGIN
  IF v_uid IS NULL OR p_endpoint IS NULL OR p_endpoint = ''
     OR p_p256dh IS NULL OR p_auth IS NULL THEN
    RETURN FALSE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = v_uid) THEN
    RETURN FALSE;
  END IF;
  INSERT INTO public.push_subscriptions
    (user_id, endpoint, p256dh, auth, user_agent, updated_at)
  VALUES
    (v_uid, p_endpoint, p_p256dh, p_auth, LEFT(p_user_agent, 300), NOW())
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id,
    p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth,
    user_agent = EXCLUDED.user_agent,
    updated_at = NOW();
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_push_subscription(TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_push_subscription(TEXT, TEXT, TEXT, TEXT)
  TO authenticated;
