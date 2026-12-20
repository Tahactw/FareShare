-- Invisible-control stripping at the notification sink
-- (pr-watch 2026-12-21 01:25, Gemini API flash-lite
-- GO-WITH-CHANGES; its ZWNJ/ZWJ caveat already met: the pattern
-- exempts U+200C/U+200D, same set as #1493/#1495; NO copy/design
-- change; Issues untouched).
--
-- #1493/#1495 stripped member free text at its write sites, but
-- notifications.title/body are composed server-side by notify_push
-- embedding that text (sender name, destination, rejection reason)
-- and rendered raw in the inbox bell + sent as the push payload.
-- Any composer that ever embeds an unstripped field (or a row
-- written before the write-site fixes) reaches the reader with
-- bidi overrides intact. Strip once at the sink: notify_push
-- regexp_replace at entry (body verbatim from
-- 20261211203500 otherwise), so inbox row and push payload agree;
-- a CHECK forbids the set at rest (live probe 2026-12-21: 5 rows,
-- 0 violating, so the CHECK applies clean). CHECK-only would
-- silently drop inbox rows through notify_push's exception handler
-- while the push still went raw. Tab/LF/CR stay (rejection reasons
-- are multiline), as do U+200C/U+200D.
-- Coordinator applies to Supabase; merging alone changes nothing.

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
  -- Invisible-control sink strip (20261221030000): title/body embed
  -- member free text (name, destination, rejection reason); strip
  -- bidi/invisible controls once here so the inbox row AND the push
  -- payload are clean. Same set as stripInvisibleControlsMultiline
  -- (tab/LF/CR and ZWNJ/ZWJ stay).
  p_title := regexp_replace(COALESCE(p_title, ''), E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]', '', 'g');
  p_body := regexp_replace(COALESCE(p_body, ''), E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]', '', 'g');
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

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_no_invisible_controls;
ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_no_invisible_controls
  CHECK (
    title !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
    AND body !~ E'[\x01-\x08\x0B\x0C\x0E-\x1F\x7F\u0080-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]'
  );
