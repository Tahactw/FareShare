-- Web Push notifications (Taha, 2026-12-11: «اعمل حوار الاشعارات بس
-- وضبطه جامد»). Architecture (free tier): DB triggers -> pg_net ->
-- Supabase Edge Function `send-push` (VAPID private key + shared webhook
-- secret live ONLY in Edge Function secrets; the same webhook secret is
-- in Supabase Vault as 'push_webhook_secret' for the triggers to read —
-- created out-of-band, never committed).
--
-- Events: member joined / group full, new group message (throttled),
-- account activated / rejected, new pending student (admins), admin
-- transfer, member left (creator).

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user
  ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_own ON public.push_subscriptions
  FOR ALL TO authenticated
  USING (auth.uid()::text = user_id)
  WITH CHECK (auth.uid()::text = user_id);
-- No anon policy: the public key can neither read nor write subscriptions.
-- The send-push Edge Function uses the service role (bypasses RLS).

-- Fire-and-forget push dispatch. Never breaks the caller's transaction:
-- pg_net is async and any failure here is swallowed (a missed push must
-- never roll back a join/message/approval).
CREATE OR REPLACE FUNCTION public.notify_push(
  p_user_ids TEXT[],
  p_title TEXT,
  p_body TEXT,
  p_url TEXT,
  p_tag TEXT
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_secret TEXT;
  v_ids TEXT[];
BEGIN
  SELECT ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_user_ids, '{}')) AS x
               WHERE x IS NOT NULL AND x <> '')
    INTO v_ids;
  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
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
REVOKE ALL ON FUNCTION public.notify_push(TEXT[], TEXT, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

-- Active members of a trip (creator included), optionally excluding one.
CREATE OR REPLACE FUNCTION public.trip_push_recipients(
  p_trip_id UUID,
  p_exclude TEXT
) RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(ARRAY(
    SELECT DISTINCT uid FROM (
      SELECT creator_id AS uid FROM public.trips WHERE id = p_trip_id
      UNION
      SELECT user_id FROM public.trip_participants
      WHERE trip_id = p_trip_id
        AND status NOT IN ('cancelled', 'completed', 'no_show')
    ) members
    WHERE uid IS DISTINCT FROM p_exclude
  ), '{}');
$$;
REVOKE ALL ON FUNCTION public.trip_push_recipients(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;

-- 1) Member joined / group full -------------------------------------------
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
      'trip-' || NEW.trip_id
    );
  ELSE
    PERFORM public.notify_push(
      v_recipients,
      'حد انضم لجروبك 👋',
      COALESCE(v_name, 'طالب') || ' انضم لجروب ' || v_trip.destination_label || ' — لسه فاضل ' || v_trip.seats_available || ' أماكن.',
      '/trips/' || NEW.trip_id || '/lobby/',
      'trip-' || NEW.trip_id
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_push_participant_joined ON public.trip_participants;
CREATE TRIGGER trg_push_participant_joined
  AFTER INSERT ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.push_on_participant_joined();

-- Reactivation of a cancelled row is also a join (reserve_reactivate).
CREATE OR REPLACE FUNCTION public.push_on_participant_rejoined()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  IF OLD.status = 'cancelled' AND NEW.status = 'confirmed' THEN
    -- Reuse the insert logic by simulating NEW.
    PERFORM public.push_on_participant_joined_row(NEW);
  END IF;
  RETURN NEW;
END;
$$;
-- (helper indirection avoided: see note in AGENT_STATE — rejoin path is
-- covered by the UPDATE trigger below calling the same body via a row fn)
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
    'trip-' || p_row.trip_id
  );
END;
$$;
DROP TRIGGER IF EXISTS trg_push_participant_rejoined ON public.trip_participants;
CREATE TRIGGER trg_push_participant_rejoined
  AFTER UPDATE OF status ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.push_on_participant_rejoined();

-- 2) Member left -> creator ------------------------------------------------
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
    'trip-' || NEW.trip_id
  );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_push_participant_left ON public.trip_participants;
CREATE TRIGGER trg_push_participant_left
  AFTER UPDATE OF status ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.push_on_participant_left();

-- 3) Admin transfer (creator_id changes) -----------------------------------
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
      'trip-' || NEW.id
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_push_admin_transfer ON public.trips;
CREATE TRIGGER trg_push_admin_transfer
  AFTER UPDATE OF creator_id ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.push_on_admin_transfer();

-- 4) New group message (throttled: at most one push per 2 quiet minutes) --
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
    RETURN NEW; -- conversation already active; tag collapse + throttle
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
    'trip-chat-' || NEW.trip_id
  );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_push_trip_message ON public.trip_messages;
CREATE TRIGGER trg_push_trip_message
  AFTER INSERT ON public.trip_messages
  FOR EACH ROW EXECUTE FUNCTION public.push_on_trip_message();

-- 5) Account activated / rejected ------------------------------------------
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
      'account'
    );
  ELSIF NEW.student_status = 'rejected' THEN
    PERFORM public.notify_push(
      ARRAY[NEW.user_id],
      'طلب التفعيل محتاج صورة أوضح',
      'صورة بطاقة الجامعة ماتقبلتش. ارفع صورة أوضح وهنراجعها تاني.',
      '/profile/',
      'account'
    );
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_push_student_status ON public.user_profiles;
CREATE TRIGGER trg_push_student_status
  AFTER UPDATE OF student_status ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.push_on_student_status();

-- 6) New pending student -> admins -----------------------------------------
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
    'admin-pending'
  );
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_push_verification_submitted
  ON public.verification_submissions;
CREATE TRIGGER trg_push_verification_submitted
  AFTER INSERT ON public.verification_submissions
  FOR EACH ROW EXECUTE FUNCTION public.push_on_verification_submitted();
