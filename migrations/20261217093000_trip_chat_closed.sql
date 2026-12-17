-- Trip chat closed after trip end (remy-work 2026-12-17, fresh hunt).
--
-- trip_messages insert RLS (trip_messages_insert_active_participant),
-- guard_trip_message_insert and the lobby canChat predicate all check
-- only the sender's participant status (confirmed/arrived_meetup/
-- boarded) -- none checks the trip's own status or departure window.
-- Nothing auto-expires a matching/locked trip, and completing or
-- cancelling a trip does not change participant rows (boarded stays
-- boarded, confirmed stays confirmed), while push_on_trip_message
-- fires notify_push to the group with no status check. So days after
-- an expired matching trip, or after cancellation/completion, any
-- member could still post in the lobby chat (live composer in the UI,
-- or direct PostgREST) and trigger group push notifications for a
-- trip that is over. Join, meetup arrival/PIN and live tracking were
-- all gated on trip status/window in prior fixes; chat was the
-- remaining hole.
--
-- Fix: guard_trip_message_insert recreated verbatim plus a trip gate
-- raising trip_chat_closed unless the trip is boarding/in_progress
-- (window may legitimately be past) or matching/locked with the
-- departure window still open (NULL window fails closed).
-- postgres/service_role bypass kept, so system messages inserted by
-- triggers/RPCs are unaffected. Reading history is unchanged.

CREATE OR REPLACE FUNCTION public.guard_trip_message_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_status TEXT;
  v_window_end TIMESTAMPTZ;
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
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
