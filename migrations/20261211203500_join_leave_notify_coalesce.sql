-- 2026-12-11 (remy-work): coalesce join/left/full notifications.
--
-- Abuse: a verified student can reserve/leave/rejoin a matching trip in
-- a loop. Every join notifies all other members, every leave notifies
-- the creator, and notify_push inserted a fresh inbox row + fired a
-- push webhook per event (only 'chat' coalesced; unread rows were
-- never pruned) — one scripted account floods members' push + inbox
-- unbounded. Leaving itself must never be rate-limited (Taha's rule:
-- leaving is the only exit, there is no cancel-trip), so the fold is
-- in notify_push only: join/left/full events for the same
-- recipient+type+trip within 10 minutes update the existing row
-- (regardless of read state, so reading it does not re-enable spam)
-- and skip the push webhook for that recipient. Actions stay
-- unlimited; the inbox always shows the latest state.
-- Gemini Q1a TRUE, Q1b SOUND with read-state/race adjustments,
-- Q2 ranked first, Q4 GO-AHEAD
-- (~/workspace/logs/fareshare-join-leave-notify/).

CREATE INDEX IF NOT EXISTS idx_notifications_user_type_trip_created
  ON public.notifications (user_id, type, trip_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.notify_push(
  p_user_ids TEXT[],
  p_title TEXT,
  p_body TEXT,
  p_url TEXT,
  p_tag TEXT,
  p_type TEXT DEFAULT 'general',
  p_trip_id UUID DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_secret TEXT;
  v_ids TEXT[];
  v_uid TEXT;
  v_push_ids TEXT[] := '{}';
  v_coalesced BOOLEAN;
BEGIN
  SELECT ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_user_ids, '{}')) AS x
               WHERE x IS NOT NULL AND x <> '')
    INTO v_ids;
  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  -- Inbox rows (isolated: an inbox failure must not lose the push,
  -- and vice versa — the caller transaction never breaks either way).
  BEGIN
    FOREACH v_uid IN ARRAY v_ids LOOP
      v_coalesced := FALSE;
     BEGIN
      IF p_type = 'chat' AND p_trip_id IS NOT NULL THEN
        UPDATE public.notifications
        SET title = p_title, body = p_body, url = p_url,
            created_at = NOW()
        WHERE id = (
          SELECT id FROM public.notifications
          WHERE user_id = v_uid AND type = 'chat'
            AND trip_id = p_trip_id AND NOT is_read
          ORDER BY created_at DESC LIMIT 1
        );
        IF NOT FOUND THEN
          INSERT INTO public.notifications
            (user_id, type, title, body, url, trip_id)
          VALUES (v_uid, p_type, p_title, p_body, p_url, p_trip_id);
        END IF;
      ELSIF p_type IN ('join', 'left', 'full') AND p_trip_id IS NOT NULL THEN
        -- Serialize concurrent churn for this recipient+type+trip so
        -- two simultaneous events cannot both miss and insert.
        PERFORM pg_advisory_xact_lock(
          hashtext(v_uid || ':' || p_type || ':' || p_trip_id::text));
        UPDATE public.notifications
        SET title = p_title, body = p_body, url = p_url,
            created_at = NOW(), is_read = FALSE
        WHERE id = (
          SELECT id FROM public.notifications
          WHERE user_id = v_uid AND type = p_type
            AND trip_id = p_trip_id
            AND created_at > NOW() - INTERVAL '10 minutes'
          ORDER BY created_at DESC LIMIT 1
        );
        IF FOUND THEN
          v_coalesced := TRUE;
        ELSE
          INSERT INTO public.notifications
            (user_id, type, title, body, url, trip_id)
          VALUES (v_uid, p_type, p_title, p_body, p_url, p_trip_id);
        END IF;
      ELSE
        INSERT INTO public.notifications
          (user_id, type, title, body, url, trip_id)
        VALUES (v_uid, p_type, p_title, p_body, p_url, p_trip_id);
      END IF;
     EXCEPTION WHEN OTHERS THEN
      NULL; -- one bad recipient never loses the others' inbox rows
     END;
      -- Push goes to everyone except recipients whose event folded
      -- into a recent row. An inbox error leaves v_coalesced FALSE,
      -- so that recipient still gets the push (previous behavior).
      IF NOT v_coalesced THEN
        v_push_ids := array_append(v_push_ids, v_uid);
      END IF;
    END LOOP;
    -- Retention: read rows older than 30 days, anything older than
    -- 90 days (unread rows were previously kept forever).
    DELETE FROM public.notifications
    WHERE user_id = ANY(v_ids)
      AND ((is_read AND created_at < NOW() - INTERVAL '30 days')
           OR created_at < NOW() - INTERVAL '90 days');
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  IF v_push_ids IS NULL OR array_length(v_push_ids, 1) IS NULL THEN
    RETURN;
  END IF;
  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets WHERE name = 'push_webhook_secret' LIMIT 1;
  IF v_secret IS NULL THEN
    RETURN;
  END IF;
  PERFORM net.http_post(
    url := 'https://oqcmbdizureyoauiyxry.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-push-secret', v_secret
    ),
    body := jsonb_build_object(
      'user_ids', to_jsonb(v_push_ids),
      'title', p_title,
      'body', p_body,
      'url', p_url,
      'tag', p_tag
    )
  );
EXCEPTION WHEN OTHERS THEN
  RETURN;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_push(TEXT[], TEXT, TEXT, TEXT, TEXT, TEXT, UUID)
  FROM PUBLIC, anon, authenticated;
