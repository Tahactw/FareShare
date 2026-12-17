-- Push endpoint host allowlist (SSRF surface, audit-1022 NEXT QUEUE).
--
-- claim_push_subscription / guard_push_subscription_write only required
-- https://, so any authenticated user could register an arbitrary https
-- URL as their push endpoint and the send-push Edge Function would POST
-- the (encrypted) notification payload + VAPID headers to that host on
-- every notification trigger for the user. Restrict endpoints to the
-- known Web Push service hosts (Chrome/Brave/Opera FCM, Firefox Mozilla,
-- Safari Apple, Edge WNS). Live check 2026-12-17: the only stored
-- endpoint host is updates.push.services.mozilla.com.
-- send-push filters by the same allowlist as defense in depth.

CREATE OR REPLACE FUNCTION public.push_endpoint_allowed(p_endpoint TEXT)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = public
AS $$
  SELECT COALESCE(p_endpoint IS NOT NULL
    AND char_length(p_endpoint) <= 2000
    AND (
      lower(substring(p_endpoint FROM '^https://([^/:?#]+)')) IN (
        'fcm.googleapis.com',
        'android.googleapis.com',
        'updates.push.services.mozilla.com',
        'web.push.apple.com'
      )
      OR lower(substring(p_endpoint FROM '^https://([^/:?#]+)'))
           LIKE '%.notify.windows.com'
    ), FALSE);
$$;
REVOKE ALL ON FUNCTION public.push_endpoint_allowed(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.push_endpoint_allowed(TEXT) TO authenticated;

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
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM public.push_subscriptions
      WHERE user_id = NEW.user_id) >= 10 THEN
    RAISE EXCEPTION 'push_subscription_quota' USING ERRCODE = '23514';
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
