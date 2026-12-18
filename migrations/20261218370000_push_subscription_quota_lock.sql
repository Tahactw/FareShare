-- Push subscription quota concurrency lock (remy-work 2026-12-18
-- 18:29, fresh audit hunt, no open PRs; Gemini web2api upstream
-- 401 known/reported, NO copy/design change; Issues untouched).
--
-- Same class as the 17:55 rate-cap guard locks (20261218350000),
-- the one cap that round missed: the 10-endpoints-per-user push
-- quota is SELECT-count-then-INSERT with no lock in BOTH entry
-- points -- claim_push_subscription (the client RPC) and
-- guard_push_subscription_write (direct PostgREST inserts).
-- Verified on main + live 2026-12-18: both defs carry the >= 10
-- cap, neither carries an advisory lock, claim is granted to
-- authenticated. Parallel transactions each count only committed
-- rows, so a burst registers unbounded endpoints for one user
-- and every notification trigger then fans out to all of them
-- through send-push.
--
-- claim_push_subscription has a second race in the same shape:
-- it SELECTs the existing endpoint row, checks the rebind keys
-- only when a row was found, then INSERT ... ON CONFLICT
-- (endpoint) DO UPDATE. Two parallel first-time claims of the
-- same endpoint by different users both see no row, skip the
-- key check, and the loser's conflict-update silently rebinds
-- the endpoint to the other account.
--
-- Fix: pg_advisory_xact_lock per user (same namespaced key in
-- the RPC and the guard, so the two entry points serialize
-- against each other; the RPC's own insert re-enters its lock
-- in the guard) before the quota count, plus a per-endpoint
-- lock in the RPC before the existing-row check. Bodies
-- otherwise verbatim from 20261217163000.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.claim_push_subscription(
  p_endpoint TEXT, p_p256dh TEXT, p_auth TEXT, p_user_agent TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_existing public.push_subscriptions%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR p_endpoint IS NULL OR p_p256dh IS NULL
     OR p_auth IS NULL
     OR NOT public.push_endpoint_allowed(p_endpoint)
     OR char_length(p_p256dh) > 500 OR char_length(p_auth) > 500 THEN
    RETURN FALSE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = v_uid) THEN
    RETURN FALSE;
  END IF;
  -- Serialize quota counting per user and the endpoint rebind
  -- check per endpoint (20261218370000); user lock first, the
  -- same key guard_push_subscription_write takes on insert.
  PERFORM pg_advisory_xact_lock(
    hashtext('fareshare_push_subscription_quota:' || v_uid));
  PERFORM pg_advisory_xact_lock(
    hashtext('fareshare_push_endpoint:' || p_endpoint));
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions
                 WHERE endpoint = p_endpoint)
     AND (SELECT count(*) FROM public.push_subscriptions
          WHERE user_id = v_uid) >= 10 THEN
    RETURN FALSE;
  END IF;
  SELECT * INTO v_existing FROM public.push_subscriptions
  WHERE endpoint = p_endpoint;
  -- Rebinding another account's endpoint requires the subscription keys
  -- only the owning browser holds; knowing the endpoint is not enough.
  IF FOUND AND v_existing.user_id <> v_uid
     AND (v_existing.p256dh <> p_p256dh OR v_existing.auth <> p_auth) THEN
    RETURN FALSE;
  END IF;
  INSERT INTO public.push_subscriptions
    (user_id, endpoint, p256dh, auth, user_agent, updated_at)
  VALUES (v_uid, p_endpoint, p_p256dh, p_auth, LEFT(p_user_agent, 300), now())
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent,
    updated_at = now();
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_push_subscription(TEXT,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_push_subscription(TEXT,TEXT,TEXT,TEXT)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_push_subscription_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    -- Same per-user key as claim_push_subscription, so direct
    -- inserts and RPC claims count against one serialized quota.
    PERFORM pg_advisory_xact_lock(
      hashtext('fareshare_push_subscription_quota:' || NEW.user_id));
    IF (SELECT count(*) FROM public.push_subscriptions
        WHERE user_id = NEW.user_id) >= 10 THEN
      RAISE EXCEPTION 'push_subscription_quota' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT public.push_endpoint_allowed(NEW.endpoint)
     OR char_length(NEW.p256dh) > 500 OR char_length(NEW.auth) > 500 THEN
    RAISE EXCEPTION 'invalid_push_subscription' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS push_subscriptions_guard_write
  ON public.push_subscriptions;
CREATE TRIGGER push_subscriptions_guard_write
BEFORE INSERT OR UPDATE ON public.push_subscriptions
FOR EACH ROW EXECUTE FUNCTION public.guard_push_subscription_write();
