-- Safety-report insert: reported_user_id pin + data_request severity
-- (pr-watch 2026-12-18 21:25, fresh audit hunt, no open PRs; Gemini
-- via Notebook per Taha override, NO copy/design change; Issues
-- untouched).
--
-- guard_safety_report_insert (20261218350000) rejects direct SOS
-- rows, pins status/review metadata, caps description length and
-- rate-limits -- but 20261218300000's own header noted the /safety
-- client never sends reported_user_id, and the fix never pinned it.
-- A direct PostgREST insert can therefore stamp ANY user as
-- reported_user_id, and the admin safety queue renders that person
-- as the reported party (AdminSafetyReports reportedName) even
-- though no client flow ever names one -- framing a student who
-- was never reported through the app. send_trip_sos does not set
-- reported_user_id either (definer insert, bypasses this guard).
--
-- Same class, client semantics the guard never mirrored:
--   * /safety forces severity='medium' for category='data_request'
--     (no severity UI for data requests); a direct insert could
--     file a critical data_request and jump safety triage.
--   * /safety requires a trimmed description of at least 10
--     characters; a direct insert could file empty/whitespace
--     reports into the admin queue.
--
-- Fix: pin reported_user_id NULL, force data_request severity to
-- 'medium', reject trimmed descriptions under 10 chars. Function
-- otherwise verbatim from 20261218350000 (rate-cap lock kept).
-- Live probe before writing: 0 safety_reports, guard carries
-- neither pin. No legitimate flow sends any of the three.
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
  -- No client flow names a reported user; the queue must never
  -- render a direct-API-supplied name as the reported party.
  NEW.reported_user_id := NULL;
  IF NEW.category = 'data_request' THEN
    NEW.severity := 'medium';
  END IF;
  NEW.resolution_note := NULL;
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  IF char_length(btrim(NEW.description)) < 10 THEN
    RAISE EXCEPTION 'description_too_short' USING ERRCODE = '23514';
  END IF;
  IF char_length(NEW.description) > 2000 THEN
    RAISE EXCEPTION 'description_too_long' USING ERRCODE = '23514';
  END IF;
  IF public.recent_safety_report_count(NEW.reporter_id) >= 5 THEN
    RAISE EXCEPTION 'report_rate_limited' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
