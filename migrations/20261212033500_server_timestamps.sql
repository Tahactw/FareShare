-- 2026-12-12 (remy-work): server timestamps — created_at is not
-- client-writable.
--
-- authenticated holds table-level INSERT on the tables below and no
-- guard forced created_at (DEFAULT now() only applies when the client
-- omits it; PostgREST happily stores a supplied value). Abuse, all
-- code-proven: backdated trip_messages / departure_room_messages /
-- safety_reports bypass the 20-per-60s chat and 5-per-24h safety rate
-- limits (both count WHERE created_at > now() - window); a
-- future-dated chat message suppresses the trip's chat pushes until
-- that future time (push_on_trip_message throttles on
-- MAX(created_at)) and pins at the end of the latest-200 lobby load;
-- a backdated verification_submission jumps the admin FIFO queue and
-- a future-dated one stays the "latest submission" after
-- rejection+resubmit; trip_participants.created_at steers leave_trip
-- admin transfer (earliest created_at wins) and was settable on
-- creator self-insert and direct own-row UPDATE. trips and
-- commute_intents already force created_at (20261211223500).
--
-- Fix: BEFORE INSERT force created_at = now() (plus updated_at where
-- the table has one), BEFORE UPDATE pin created_at = OLD (plus
-- updated_at = now()). arrived_at / payer_marked_paid_at /
-- payee_confirmed_at are forced to now() when a direct write newly
-- sets them (the client only ever sends its own now(); there is no
-- offline queue). postgres/service_role bypass so backfills, fixtures
-- and SECURITY DEFINER RPC inserts (which never take a client
-- timestamp) keep working. Trigger names start with aaa_ so forcing
-- runs before the existing guard triggers alphabetically — in
-- particular settlements_guard_update still pins the other party's
-- timestamp back to OLD after this trigger normalizes a changed one.
-- Gemini Q1/Q2 TRUE, Q3/Q4 adjustments applied, Q5 GO
-- (~/workspace/logs/fareshare-server-timestamps/).

CREATE OR REPLACE FUNCTION public.server_ts_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := now();
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.server_ts_insert_updated()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := now();
  NEW.updated_at := now();
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.server_ts_update_pin()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := OLD.created_at;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.server_ts_update_pin_updated()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.server_ts_participant_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := OLD.created_at;
  IF NEW.arrived_at IS NOT NULL
     AND NEW.arrived_at IS DISTINCT FROM OLD.arrived_at THEN
    NEW.arrived_at := now();
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.server_ts_settlement_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := now();
  IF NEW.status = 'payer_sent' THEN
    NEW.payer_marked_paid_at := now();
  ELSE
    NEW.payer_marked_paid_at := NULL;
  END IF;
  RETURN NEW;
END; $$;

CREATE OR REPLACE FUNCTION public.server_ts_settlement_update()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  NEW.created_at := OLD.created_at;
  IF NEW.payer_marked_paid_at IS NOT NULL
     AND NEW.payer_marked_paid_at IS DISTINCT FROM OLD.payer_marked_paid_at THEN
    NEW.payer_marked_paid_at := now();
  END IF;
  IF NEW.payee_confirmed_at IS NOT NULL
     AND NEW.payee_confirmed_at IS DISTINCT FROM OLD.payee_confirmed_at THEN
    NEW.payee_confirmed_at := now();
  END IF;
  RETURN NEW;
END; $$;

-- INSERT: force created_at on every client-insertable table.
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.trip_messages;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.trip_messages
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.departure_room_messages;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.departure_room_messages
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.safety_reports;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.safety_reports
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.verification_submissions;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.verification_submissions
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.trip_participants;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.trip_ratings;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.trip_ratings
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.vehicles;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.user_blocks;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.user_blocks
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.user_profiles;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert_updated();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.push_subscriptions;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_insert_updated();
DROP TRIGGER IF EXISTS aaa_server_ts_insert ON public.settlements;
CREATE TRIGGER aaa_server_ts_insert BEFORE INSERT ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_settlement_insert();

-- UPDATE: pin created_at where a direct update path exists.
DROP TRIGGER IF EXISTS aaa_server_ts_update ON public.trip_participants;
CREATE TRIGGER aaa_server_ts_update BEFORE UPDATE ON public.trip_participants
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_participant_update();
DROP TRIGGER IF EXISTS aaa_server_ts_update ON public.vehicles;
CREATE TRIGGER aaa_server_ts_update BEFORE UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_update_pin();
DROP TRIGGER IF EXISTS aaa_server_ts_update ON public.verification_submissions;
CREATE TRIGGER aaa_server_ts_update BEFORE UPDATE ON public.verification_submissions
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_update_pin();
DROP TRIGGER IF EXISTS aaa_server_ts_update ON public.user_profiles;
CREATE TRIGGER aaa_server_ts_update BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_update_pin_updated();
DROP TRIGGER IF EXISTS aaa_server_ts_update ON public.push_subscriptions;
CREATE TRIGGER aaa_server_ts_update BEFORE UPDATE ON public.push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_update_pin_updated();
DROP TRIGGER IF EXISTS aaa_server_ts_update ON public.settlements;
CREATE TRIGGER aaa_server_ts_update BEFORE UPDATE ON public.settlements
  FOR EACH ROW EXECUTE FUNCTION public.server_ts_settlement_update();
