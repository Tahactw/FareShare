-- Rate-cap insert guard concurrency locks (pr-watch 2026-12-18
-- 17:55, fresh audit hunt, no open fleet PRs; Gemini web2api
-- relaunched, upstream 401 known/reported, NO copy/design change;
-- Issues untouched).
--
-- Same class as the 17:29 safety RPC locks (20261218340000), one
-- layer down: the three client insert rate caps all
-- SELECT-count-then-INSERT with no lock, so parallel direct-API
-- transactions each count only committed rows and every one
-- passes:
--   * guard_safety_report_insert: 5 reports/24h per reporter --
--     a parallel burst floods the admin safety queue (FIFO
--     burial makes real reports harder to reach).
--   * guard_trip_message_insert: 20 messages/60s per sender --
--     a parallel burst floods the lobby chat and fires
--     push_on_trip_message group push per row.
--   * guard_user_block_insert: 200 blocks total / 30 per hour
--     per blocker -- a parallel burst inflates every surface
--     that reads the block list.
-- Creation rate limits already serialize this way
-- (check_and_log_creation advisory lock); these three guards
-- never got the same treatment.
--
-- Fix: pg_advisory_xact_lock per reporter/sender/blocker right
-- after the postgres/service_role/admin bypass in each guard
-- (namespaced keys, so no cross-guard or user-lock ordering
-- interaction), bodies otherwise verbatim. Privileged paths
-- (send_trip_sos definer insert, system messages) bypass
-- before the lock exactly as before; a multi-row insert in one
-- transaction re-enters its own lock and counts its own rows.
--
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.guard_safety_report_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtext('fareshare_safety_report_rate:' || NEW.reporter_id));
  IF NEW.category = 'sos' THEN
    RAISE EXCEPTION 'sos_rpc_only' USING ERRCODE = '42501';
  END IF;
  NEW.status := 'open';
  NEW.resolution_note := NULL;
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  IF char_length(NEW.description) > 2000 THEN
    RAISE EXCEPTION 'description_too_long' USING ERRCODE = '23514';
  END IF;
  IF public.recent_safety_report_count(NEW.reporter_id) >= 5 THEN
    RAISE EXCEPTION 'report_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_trip_message_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_status TEXT;
  v_window_end TIMESTAMPTZ;
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(
    hashtext('fareshare_trip_message_rate:' || NEW.sender_id));
  IF NEW.message_type = 'system' OR char_length(trim(NEW.body)) = 0 THEN
    RAISE EXCEPTION 'invalid_message' USING ERRCODE = '23514';
  END IF;
  SELECT status, departure_window_end INTO v_status, v_window_end
  FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND
     OR NOT (
       v_status IN ('boarding', 'in_progress')
       OR (v_status IN ('matching', 'locked')
           AND v_window_end IS NOT NULL AND v_window_end > now())
     ) THEN
    RAISE EXCEPTION 'trip_chat_closed' USING ERRCODE = '23514';
  END IF;
  IF public.recent_trip_message_count(NEW.sender_id) >= 20 THEN
    RAISE EXCEPTION 'message_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.guard_user_block_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtext('fareshare_user_block_rate:' || NEW.blocker_id));
  IF (SELECT count(*) FROM public.user_blocks
      WHERE blocker_id = NEW.blocker_id) >= 200 THEN
    RAISE EXCEPTION 'block_limit_reached' USING ERRCODE = '23514';
  END IF;
  IF (SELECT count(*) FROM public.user_blocks
      WHERE blocker_id = NEW.blocker_id
        AND created_at > now() - interval '1 hour') >= 30 THEN
    RAISE EXCEPTION 'block_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
