-- In-app notifications inbox (Taha, 2026-12-11 10:19 EET: «لا انا مش
-- عايزها كده خليه جمب طلبة هيليوبليس فوق لما تدوسها تفتح وتكون قائمة
-- بكل الاشعارات وفيه زي جرس عشان يفعل الاشعارت بس صغير»).
-- The big home PushCard is removed; a small header bell opens this
-- inbox. Every push event ALSO writes an inbox row here, in the same
-- notify_push() call, so push + inbox can never diverge.

CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'general',
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '/home/',
  trip_id UUID,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id) WHERE NOT is_read;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- Own rows only: read + mark-read. No INSERT/DELETE policy for
-- authenticated/anon — rows are written server-side by notify_push
-- (SECURITY DEFINER) and pruned there too.
DROP POLICY IF EXISTS notifications_own_select ON public.notifications;
CREATE POLICY notifications_own_select ON public.notifications
  FOR SELECT TO authenticated
  USING (auth.uid()::text = user_id);
DROP POLICY IF EXISTS notifications_own_update ON public.notifications;
CREATE POLICY notifications_own_update ON public.notifications
  FOR UPDATE TO authenticated
  USING (auth.uid()::text = user_id)
  WITH CHECK (auth.uid()::text = user_id);

-- notify_push gains p_type/p_trip_id (defaults keep any 5-arg caller
-- working) and writes the inbox rows before dispatching the push.
-- Chat rows coalesce: one unread chat row per user+trip, refreshed.
DROP FUNCTION IF EXISTS public.notify_push(TEXT[], TEXT, TEXT, TEXT, TEXT);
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
      ELSE
        INSERT INTO public.notifications
          (user_id, type, title, body, url, trip_id)
        VALUES (v_uid, p_type, p_title, p_body, p_url, p_trip_id);
      END IF;
     EXCEPTION WHEN OTHERS THEN
      NULL; -- one bad recipient never loses the others' inbox rows
     END;
    END LOOP;
    -- Retention: drop read rows older than 30 days for these users.
    DELETE FROM public.notifications
    WHERE user_id = ANY(v_ids) AND is_read
      AND created_at < NOW() - INTERVAL '30 days';
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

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
      'user_ids', to_jsonb(v_ids),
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

-- Recreate the event triggers' functions with explicit type/trip_id.
-- Bodies identical to 20261211101500 except the notify_push args.

CREATE OR REPLACE FUNCTION public.push_on_participant_joined()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_name TEXT;
  v_recipients TEXT[];
BEGIN
  IF NEW.status <> 'confirmed' THEN RETURN NEW; END IF;
  SELECT * INTO v_trip FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND OR v_trip.status NOT IN ('matching', 'locked') THEN
    RETURN NEW;
  END IF;
  v_recipients := public.trip_push_recipients(NEW.trip_id, NEW.user_id);
  IF array_length(v_recipients, 1) IS NULL THEN RETURN NEW; END IF;
  SELECT split_part(full_name, ' ', 1) INTO v_name
  FROM public.user_profiles WHERE user_id = NEW.user_id;
  IF v_trip.seats_available <= 0 THEN
    PERFORM public.notify_push(
      v_recipients,
      'الجروب اكتمل 🎉',
      COALESCE(v_name, 'طالب') || ' انضم، وجروب ' || v_trip.destination_label || ' بقى كامل. اتفقوا على نقطة التجمع!',
      '/trips/' || NEW.trip_id || '/lobby/',
      'trip-' || NEW.trip_id,
      'full', NEW.trip_id
    );
  ELSE
    PERFORM public.notify_push(
      v_recipients,
      'حد انضم لجروبك 👋',
      COALESCE(v_name, 'طالب') || ' انضم لجروب ' || v_trip.destination_label || ' — لسه فاضل ' || v_trip.seats_available || ' أماكن.',
      '/trips/' || NEW.trip_id || '/lobby/',
      'trip-' || NEW.trip_id,
      'join', NEW.trip_id
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_participant_joined_row(
  p_row public.trip_participants
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_name TEXT;
  v_recipients TEXT[];
BEGIN
  SELECT * INTO v_trip FROM public.trips WHERE id = p_row.trip_id;
  IF NOT FOUND OR v_trip.status NOT IN ('matching', 'locked') THEN RETURN; END IF;
  v_recipients := public.trip_push_recipients(p_row.trip_id, p_row.user_id);
  IF array_length(v_recipients, 1) IS NULL THEN RETURN; END IF;
  SELECT split_part(full_name, ' ', 1) INTO v_name
  FROM public.user_profiles WHERE user_id = p_row.user_id;
  PERFORM public.notify_push(
    v_recipients,
    CASE WHEN v_trip.seats_available <= 0 THEN 'الجروب اكتمل 🎉'
         ELSE 'حد انضم لجروبك 👋' END,
    COALESCE(v_name, 'طالب') || ' انضم لجروب ' || v_trip.destination_label || '.',
    '/trips/' || p_row.trip_id || '/lobby/',
    'trip-' || p_row.trip_id,
    CASE WHEN v_trip.seats_available <= 0 THEN 'full' ELSE 'join' END,
    p_row.trip_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_participant_left()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_name TEXT;
BEGIN
  IF OLD.status = 'cancelled' OR NEW.status <> 'cancelled' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_trip FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND OR v_trip.creator_id = NEW.user_id THEN RETURN NEW; END IF;
  IF v_trip.status NOT IN ('matching', 'locked') THEN RETURN NEW; END IF;
  SELECT split_part(full_name, ' ', 1) INTO v_name
  FROM public.user_profiles WHERE user_id = NEW.user_id;
  PERFORM public.notify_push(
    ARRAY[v_trip.creator_id],
    'حد ساب الجروب',
    COALESCE(v_name, 'عضو') || ' خرج من جروب ' || v_trip.destination_label || ' — بقى فيه مكان فاضي.',
    '/trips/' || NEW.trip_id || '/lobby/',
    'trip-' || NEW.trip_id,
    'left', NEW.trip_id
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_admin_transfer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.creator_id IS DISTINCT FROM NEW.creator_id THEN
    PERFORM public.notify_push(
      ARRAY[NEW.creator_id],
      'بقيت أدمن الجروب 👑',
      'صاحب جروب ' || NEW.destination_label || ' خرج، وإنت بقيت الأدمن. كمّل الاتفاق مع الجروب!',
      '/trips/' || NEW.id || '/lobby/',
      'trip-' || NEW.id,
      'admin_transfer', NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_trip_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_name TEXT;
  v_prev TIMESTAMPTZ;
BEGIN
  IF NEW.message_type <> 'text' THEN RETURN NEW; END IF;
  SELECT MAX(created_at) INTO v_prev FROM public.trip_messages
  WHERE trip_id = NEW.trip_id AND id <> NEW.id
    AND message_type = 'text';
  IF v_prev IS NOT NULL AND v_prev > NOW() - INTERVAL '2 minutes' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_trip FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT split_part(full_name, ' ', 1) INTO v_name
  FROM public.user_profiles WHERE user_id = NEW.sender_id;
  PERFORM public.notify_push(
    public.trip_push_recipients(NEW.trip_id, NEW.sender_id),
    'رسالة في جروب ' || v_trip.destination_label || ' 💬',
    COALESCE(v_name, 'زميلك') || ': ' || LEFT(NEW.body, 90),
    '/trips/' || NEW.trip_id || '/lobby/',
    'trip-chat-' || NEW.trip_id,
    'chat', NEW.trip_id
  );
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_student_status()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.student_status IS NOT DISTINCT FROM NEW.student_status THEN
    RETURN NEW;
  END IF;
  IF NEW.student_status = 'verified' THEN
    PERFORM public.notify_push(
      ARRAY[NEW.user_id],
      'حسابك اتفعّل ✅',
      'أهلاً بيك في فير شير! دلوقتي تقدر تدوّر على رحلة أو تنشئ جروب.',
      '/home/',
      'account',
      'activated', NULL
    );
  ELSIF NEW.student_status = 'rejected' THEN
    PERFORM public.notify_push(
      ARRAY[NEW.user_id],
      'طلب التفعيل محتاج صورة أوضح',
      'صورة بطاقة الجامعة ماتقبلتش. ارفع صورة أوضح وهنراجعها تاني.',
      '/profile/',
      'account',
      'rejected', NULL
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.push_on_verification_submitted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_name TEXT;
  v_admins TEXT[];
BEGIN
  IF NEW.submission_type <> 'student_id' OR NEW.status <> 'pending' THEN
    RETURN NEW;
  END IF;
  SELECT ARRAY(SELECT user_id FROM public.user_profiles
               WHERE 'admin' = ANY(role_flags)) INTO v_admins;
  SELECT full_name INTO v_name FROM public.user_profiles
  WHERE user_id = NEW.user_id;
  PERFORM public.notify_push(
    v_admins,
    'طالب جديد بانتظار التفعيل 🪪',
    COALESCE(v_name, 'طالب') || ' رفع صورة بطاقة الجامعة ومستني مراجعتك.',
    '/admin/verifications/',
    'admin-pending',
    'new_student', NULL
  );
  RETURN NEW;
END;
$$;
