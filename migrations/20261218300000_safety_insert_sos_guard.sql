-- Safety-report insert guard: SOS is RPC-only, review metadata is
-- server-owned (2026-12-18, Remy remy-work audit hunt; Gemini
-- web2api upstream 401 known/reported, no copy/design change).
--
-- Verified on main + live 2026-12-18: guard_safety_report_insert
-- forced status='open', capped description length and rate-limited
-- to 5 reports/hour, but pinned nothing else. The /safety client
-- never sends category='sos' (its category list has no SOS) and
-- never sends reported_user_id / resolution_note / reviewed_by /
-- reviewed_at, yet a direct PostgREST insert could:
--   * forge category='sos' + severity='critical' rows for any
--     trip_id, bypassing send_trip_sos entirely (trip-membership
--     check, active-trip window, 2-minute panic dedupe, admin
--     push) and polluting the admin safety queue with fake SOS
--     triage ahead of real ones;
--   * stamp reviewed_by / reviewed_at / resolution_note on a
--     brand-new open report, faking an admin review that never
--     happened (the queue renders reviewer name from reviewed_by).
-- send_trip_sos is SECURITY DEFINER and inserts as the function
-- owner, so it bypasses this guard exactly as before; legitimate
-- /safety inserts are unchanged.
--
-- Also retire recent_room_message_count: departure rooms were
-- retired in 20261218260000 and its only caller is the room
-- message insert guard, but EXECUTE is still granted to
-- authenticated live. service_role keeps its grant.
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

REVOKE ALL ON FUNCTION public.recent_room_message_count(TEXT)
  FROM PUBLIC, anon, authenticated;
