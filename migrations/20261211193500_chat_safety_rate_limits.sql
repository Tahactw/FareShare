-- 2026-12-11: Add bounded per-user insert rate limits.
-- Unbounded inserts can flood lobby message loads and manual safety-report triage,
-- and can exhaust free-tier database capacity. Bounded, index-backed counts limit
-- that abuse cheaply while preserving the existing guard behavior.

CREATE INDEX IF NOT EXISTS trip_messages_sender_id_created_at_idx
  ON public.trip_messages (sender_id, created_at);

CREATE INDEX IF NOT EXISTS safety_reports_reporter_id_created_at_idx
  ON public.safety_reports (reporter_id, created_at);

CREATE INDEX IF NOT EXISTS departure_room_messages_sender_id_created_at_idx
  ON public.departure_room_messages (sender_id, created_at);

CREATE OR REPLACE FUNCTION public.recent_trip_message_count(p_sender_id TEXT)
RETURNS INT LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT count(*)::INT
  FROM (
    SELECT 1
    FROM public.trip_messages
    WHERE sender_id = p_sender_id
      AND created_at > now() - interval '60 seconds'
    LIMIT 20
  ) AS recent_messages;
$$;

REVOKE ALL ON FUNCTION public.recent_trip_message_count(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_trip_message_count(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.recent_room_message_count(p_sender_id TEXT)
RETURNS INT LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT count(*)::INT
  FROM (
    SELECT 1
    FROM public.departure_room_messages
    WHERE sender_id = p_sender_id
      AND created_at > now() - interval '60 seconds'
    LIMIT 20
  ) AS recent_messages;
$$;

REVOKE ALL ON FUNCTION public.recent_room_message_count(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_room_message_count(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.recent_safety_report_count(p_reporter_id TEXT)
RETURNS INT LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT count(*)::INT
  FROM (
    SELECT 1
    FROM public.safety_reports
    WHERE reporter_id = p_reporter_id
      AND created_at > now() - interval '24 hours'
    LIMIT 5
  ) AS recent_reports;
$$;

REVOKE ALL ON FUNCTION public.recent_safety_report_count(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_safety_report_count(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_trip_message_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  IF NEW.message_type = 'system' OR char_length(trim(NEW.body)) = 0 THEN
    RAISE EXCEPTION 'invalid_message' USING ERRCODE = '23514';
  END IF;
  IF public.recent_trip_message_count(NEW.sender_id) >= 20 THEN
    RAISE EXCEPTION 'message_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.guard_safety_report_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') OR public.current_user_is_admin() THEN RETURN NEW; END IF;
  NEW.status := 'open';
  IF char_length(NEW.description) > 2000 THEN
    RAISE EXCEPTION 'description_too_long' USING ERRCODE = '23514';
  END IF;
  IF public.recent_safety_report_count(NEW.reporter_id) >= 5 THEN
    RAISE EXCEPTION 'report_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.guard_room_message_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  IF NEW.kind IS DISTINCT FROM 'user' OR COALESCE(char_length(trim(NEW.body)), 0) = 0 THEN
    RAISE EXCEPTION 'invalid_message' USING ERRCODE = '23514';
  END IF;
  IF public.recent_room_message_count(NEW.sender_id) >= 20 THEN
    RAISE EXCEPTION 'message_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS departure_room_messages_guard_insert ON public.departure_room_messages;

CREATE TRIGGER departure_room_messages_guard_insert
BEFORE INSERT ON public.departure_room_messages
FOR EACH ROW
EXECUTE FUNCTION public.guard_room_message_insert();