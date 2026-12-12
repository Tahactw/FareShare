-- 2026-12-12 (remy-work): commute_intents UPDATE guard.
--
-- commute_intents was the only client-updatable table with no UPDATE
-- guard trigger: policy commute_intents_update_own only checks
-- user_id = current_auth_user_id(), and authenticated holds UPDATE on
-- every column. A scripted user could resurrect a cancelled/matched
-- intent back to 'searching' with a fresh window/destination/seats,
-- unlimited times -- bypassing the 10/hr creation rate limit and the
-- insert window bounds ([now-1h, now+7d]) that guard_intent_insert
-- enforces, and rewriting created_at (no aaa_server_ts trigger here).
-- The only client update sites set status searching->cancelled
-- (commute/new retireAndResubmit) and searching->matched (matches
-- consumeIntentAfterTripCreation); nothing writes 'expired'.
--
-- Fix: BEFORE UPDATE guard -- postgres/service_role/admin bypass
-- (future expiry sweep stays possible); otherwise pin every column
-- except status to OLD and allow only searching->cancelled,
-- searching->matched, or a same-status no-op, raising 23514
-- otherwise. Trigger name sorts before intents_gender_policy_guard
-- so a pinned gender_policy reaches it already equal to OLD.
-- Gemini Q1 TRUE, Q2 trigger-only, Q3 no legitimate flow breaks,
-- Q4 ranked first, Q5 GO (~/workspace/logs/fareshare-intent-update-guard/).

CREATE OR REPLACE FUNCTION public.guard_intent_update()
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
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NOT (OLD.status = 'searching'
              AND NEW.status IN ('cancelled', 'matched')) THEN
    RAISE EXCEPTION 'intent_status_transition_forbidden'
      USING ERRCODE = '23514';
  END IF;
  NEW.id := OLD.id;
  NEW.user_id := OLD.user_id;
  NEW.campus_id := OLD.campus_id;
  NEW.destination_label := OLD.destination_label;
  NEW.destination_point := OLD.destination_point;
  NEW.departure_window_start := OLD.departure_window_start;
  NEW.departure_window_end := OLD.departure_window_end;
  NEW.expires_at := OLD.expires_at;
  NEW.gender_policy := OLD.gender_policy;
  NEW.preferred_mode := OLD.preferred_mode;
  NEW.seats_needed := OLD.seats_needed;
  NEW.max_wait_minutes := OLD.max_wait_minutes;
  NEW.created_at := OLD.created_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS aaa_intent_update_guard ON public.commute_intents;
CREATE TRIGGER aaa_intent_update_guard
BEFORE UPDATE ON public.commute_intents
FOR EACH ROW EXECUTE FUNCTION public.guard_intent_update();

REVOKE EXECUTE ON FUNCTION public.guard_intent_update()
  FROM PUBLIC, anon, authenticated;
