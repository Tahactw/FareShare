-- 2026-12-17 — Remy (remy-work, audit queue empty -> fresh hunt;
-- Gemini 3.1 Pro Q1 TRUE, GO-WITH-EDITS applied).
-- guard_participant_update pinned boarded_at/cancelled_at/
-- cancellation_reason only in the non-arrival branch, so the one
-- direct write a rider owns — confirmed -> arrived_meetup inside the
-- departure window — could carry boarded_at=now() in the same
-- PostgREST PATCH and mint PIN-less boarding proof.
-- guard_settlement_insert counts tp.boarded_at IS NOT NULL as a
-- boarded seat in the rider_split fare denominator (server-computed
-- gross), and summary/meetup render boarded_at as boarded; the
-- rating gate is status-only and was never exposed. arrived_at was
-- likewise unpinned outside the arrival transition (backdatable on
-- any row state). The INSERT guard already nulls all four columns;
-- boarding/cancel transitions are SECURITY DEFINER RPCs
-- (board_trip_with_pin_status, leave_trip, reserve_trip_seat —
-- verified final definitions) and bypass this guard as postgres.
-- Fix: boarded_at/cancelled_at/cancellation_reason pinned to OLD for
-- every non-privileged update; arrived_at server-stamped now() on
-- the gated arrival transition and pinned to OLD otherwise (the
-- meetup client still sends its timestamp; it is overwritten).
-- dropoff_label/dropoff_point stay own-row editable (no fare or
-- routing invariant reads them server-side). Function otherwise
-- identical to 20261217015200.
CREATE OR REPLACE FUNCTION public.guard_participant_update()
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
  NEW.trip_id := OLD.trip_id;
  NEW.user_id := OLD.user_id;
  NEW.intent_id := OLD.intent_id;
  NEW.role := OLD.role;
  NEW.seats_reserved := OLD.seats_reserved;
  -- Boarding/cancel proof is RPC-only: never client-writable, not
  -- even piggybacked on the self-arrival write.
  NEW.boarded_at := OLD.boarded_at;
  NEW.cancelled_at := OLD.cancelled_at;
  NEW.cancellation_reason := OLD.cancellation_reason;
  -- Only self arrival is a direct write; every other transition is RPC.
  IF NOT (OLD.status = 'confirmed' AND NEW.status = 'arrived_meetup') THEN
    NEW.status := OLD.status;
    NEW.arrived_at := OLD.arrived_at;
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.trips AS t
    WHERE t.id = OLD.trip_id
      AND (
        t.status IN ('boarding', 'in_progress')
        OR (
          t.status IN ('matching', 'locked')
          AND t.departure_window_end IS NOT NULL
          AND t.departure_window_end > now()
        )
      )
  ) THEN
    NEW.status := OLD.status;
    NEW.arrived_at := OLD.arrived_at;
  ELSE
    NEW.arrived_at := now();
  END IF;
  RETURN NEW;
END;
$$;
