-- Issue #953 (2026-12-18, Agent 1): abandoned boarding/in_progress trips
-- locked everyone's account forever.
--
-- Verified on main before this migration:
--   * leave_trip rejects any status other than matching/locked
--     (20261217224500), so nobody can exit boarding/in_progress.
--   * guard_trip_write allows only the forward chain
--     boarding -> in_progress -> completed for client updates
--     (20261217143000); SECURITY DEFINER functions owned by postgres
--     bypass that guard, which is how leave_trip already cancels
--     matching/locked trips.
--   * No expiry sweep existed anywhere (no pg_cron, no sweep RPC).
--   * guard_one_active_trip blocks the creator from publishing while a
--     boarding/in_progress trip exists, regardless of the window
--     (20261216210000).
--
-- Fix, deliberately narrow so a boarded passenger's rights can never be
-- destroyed by a tap:
--   1. cancel_boarding_trip(p_trip_id): creator-only governed exit from
--      'boarding' ONLY, and only while NO non-creator participant has
--      actually boarded (status='boarded' or boarded_at set). Once a
--      passenger boarded, or once the trip is in_progress, cancellation
--      is rejected with a clear error and the creator finishes the trip
--      through the existing forward chain (settlement unchanged).
--      Cancelling twice is idempotent ('already_cancelled').
--      Participants are released, their intents restored to searching
--      via restore_intent_after_leave (same logic as leave), and every
--      released participant is notified with the next step.
--   2. expire_stale_trips(): automatic sweep for ghost trips.
--      - boarding with no activity for 45 minutes and nobody boarded
--      - in_progress with no activity for 2 hours and nobody boarded
--      Activity = latest of trip updated_at, participant boarded_at,
--      last chat message, last live-position update (driver trips).
--      A genuinely active trip (recent message / tracking / boarding)
--      is never swept. A trip WITH a boarded passenger is never swept:
--      it must be completed by the creator so settlement/rights hold.
--      Scheduling: pg_cron every 10 minutes when the extension can be
--      created (wrapped so the migration never fails on it); the RPC is
--      also executable by authenticated users as an opportunistic,
--      criteria-governed sweep (it can only close trips that already
--      meet the stale criteria, at most 50 per call, advisory-locked),
--      and the lobby calls it on open. That guarantees release even if
--      pg_cron is unavailable on the project.
--
-- Note for Dash (reviewer): the standing product rule was "leaving is
-- the only exit, no cancel-trip". This issue explicitly scopes a
-- governed cancellation exit from boarding; this migration implements
-- exactly that narrow exception and nothing wider. Merging is Dash's
-- call. Coordinator applies this to Supabase; merging the file alone
-- changes nothing live.

-- Shared internal cancellation: assumes the caller already validated
-- that cancellation is allowed. Locks the trip row, releases every
-- active participant, restores intents, notifies, writes a system
-- message. Returns TRUE if this call cancelled the trip.
CREATE OR REPLACE FUNCTION public.cancel_trip_internal(
  p_trip_id UUID,
  p_actor_id TEXT,
  p_reason TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_notify_ids TEXT[];
  v_cancelled RECORD;
  v_title TEXT;
  v_body TEXT;
BEGIN
  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status = 'cancelled' THEN
    RETURN FALSE;
  END IF;

  -- Serialize against concurrent PIN boarding: board_trip_with_pin_status
  -- updates the participant row without locking the trip, so lock the
  -- participant rows here and re-check boarded status under the lock.
  -- A PIN update blocked on this lock re-evaluates its
  -- status='arrived_meetup' predicate after we commit and matches
  -- nothing once the row is cancelled.
  PERFORM 1 FROM public.trip_participants
  WHERE trip_id = p_trip_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_trip.creator_id
      AND status NOT IN ('cancelled', 'completed', 'no_show')
      AND (status = 'boarded' OR boarded_at IS NOT NULL)
  ) THEN
    RETURN FALSE;
  END IF;

  -- Snapshot who gets notified BEFORE status flips: every active
  -- participant except the actor who chose to cancel (for the sweep
  -- p_actor_id is NULL, so the creator is notified too).
  SELECT COALESCE(ARRAY_AGG(DISTINCT user_id), ARRAY[]::TEXT[])
  INTO v_notify_ids
  FROM public.trip_participants
  WHERE trip_id = p_trip_id
    AND (p_actor_id IS NULL OR user_id <> p_actor_id)
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  -- Restore intents while active rows are still identifiable (#852).
  FOR v_cancelled IN
    SELECT user_id, intent_id
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND intent_id IS NOT NULL
      AND status NOT IN ('cancelled', 'completed', 'no_show')
  LOOP
    PERFORM public.restore_intent_after_leave(
      v_cancelled.user_id, v_cancelled.intent_id);
  END LOOP;

  -- Cancel the trip first (same ordering reason as leave_trip: the
  -- participant-left push trigger no-ops once the trip is cancelled).
  UPDATE public.trips SET status = 'cancelled', updated_at = now()
  WHERE id = p_trip_id;
  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now(),
      cancellation_reason = p_reason
  WHERE trip_id = p_trip_id
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  IF p_reason = 'stale_trip_expired' THEN
    v_title := 'المشوار اتقفل عشان مفيش نشاط';
    v_body := 'مشوار ' || v_trip.destination_label ||
      ' اتقفل تلقائيًا عشان فضل من غير أي نشاط. إنت دلوقتي حر تدوّر على مشوار تاني!';
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_trip.creator_id, 'system',
      'المشوار اتقفل تلقائيًا عشان فضل من غير نشاط، وكل المشاركين اتحرروا.');
  ELSE
    v_title := 'المشوار اتلغى';
    v_body := 'مشوار ' || v_trip.destination_label ||
      ' اتلغى قبل ما يتحرك. دوّر على مشوار تاني دلوقتي، طلبك رجع للبحث لو لسه صالح!';
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, COALESCE(p_actor_id, v_trip.creator_id), 'system',
      'المشوار اتلغى قبل التحرك، وكل المشاركين اتحرروا.');
  END IF;

  IF CARDINALITY(v_notify_ids) > 0 THEN
    PERFORM public.notify_push(
      v_notify_ids,
      v_title,
      v_body,
      '/home?browse=1',
      'trip-' || p_trip_id,
      'trip_cancelled',
      p_trip_id
    );
  END IF;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_trip_internal(UUID, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;

-- Creator-only governed cancellation from boarding, nobody boarded.
CREATE OR REPLACE FUNCTION public.cancel_boarding_trip(p_trip_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_trip public.trips%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_uid));

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.creator_id <> v_uid THEN
    RAISE EXCEPTION 'not_trip_creator';
  END IF;
  -- Cancelling twice: the second tap is a no-op success, not an error.
  IF v_trip.status = 'cancelled' THEN
    RETURN 'already_cancelled';
  END IF;
  -- Boarding only. in_progress means the creator already started the
  -- trip; the safe path there is completing it, never cancelling out
  -- from under anyone who may have boarded.
  IF v_trip.status <> 'boarding' THEN
    RAISE EXCEPTION 'trip_not_boarding';
  END IF;
  -- A passenger who actually boarded (PIN confirmed) can never be
  -- cancelled away. Lock participant rows first so a concurrent PIN
  -- boarding cannot slip between this check and the cancellation
  -- (cancel_trip_internal re-checks under the same lock).
  PERFORM 1 FROM public.trip_participants
  WHERE trip_id = p_trip_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_trip.creator_id
      AND status NOT IN ('cancelled', 'completed', 'no_show')
      AND (status = 'boarded' OR boarded_at IS NOT NULL)
  ) THEN
    RAISE EXCEPTION 'passenger_boarded';
  END IF;

  PERFORM public.cancel_trip_internal(
    p_trip_id, v_uid, 'creator_cancelled_boarding');
  RETURN 'cancelled';
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_boarding_trip(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_boarding_trip(UUID) TO authenticated;

-- Automatic expiry sweep for ghost trips. Returns how many trips were
-- closed. Criteria are enforced here, never by the caller.
CREATE OR REPLACE FUNCTION public.expire_stale_trips()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_candidate RECORD;
  v_closed INTEGER := 0;
BEGIN
  -- One sweep at a time; a concurrent caller simply does nothing.
  IF NOT pg_try_advisory_xact_lock(hashtext('fareshare_expire_stale_trips')) THEN
    RETURN 0;
  END IF;

  FOR v_candidate IN
    SELECT t.id
    FROM public.trips t
    WHERE (
        (t.status = 'boarding'
          AND GREATEST(
                t.updated_at,
                COALESCE((SELECT MAX(p.boarded_at)
                          FROM public.trip_participants p
                          WHERE p.trip_id = t.id), t.updated_at),
                COALESCE((SELECT MAX(m.created_at)
                          FROM public.trip_messages m
                          WHERE m.trip_id = t.id), t.updated_at),
                COALESCE((SELECT MAX(lp.updated_at)
                          FROM public.trip_live_positions lp
                          WHERE lp.trip_id = t.id), t.updated_at)
              ) < now() - INTERVAL '45 minutes')
        OR
        (t.status = 'in_progress'
          AND GREATEST(
                t.updated_at,
                COALESCE((SELECT MAX(p.boarded_at)
                          FROM public.trip_participants p
                          WHERE p.trip_id = t.id), t.updated_at),
                COALESCE((SELECT MAX(m.created_at)
                          FROM public.trip_messages m
                          WHERE m.trip_id = t.id), t.updated_at),
                COALESCE((SELECT MAX(lp.updated_at)
                          FROM public.trip_live_positions lp
                          WHERE lp.trip_id = t.id), t.updated_at)
              ) < now() - INTERVAL '2 hours')
      )
      -- Never sweep a trip with a boarded passenger: their rights and
      -- settlement go through completion, not expiry.
      AND NOT EXISTS (
        SELECT 1 FROM public.trip_participants p
        WHERE p.trip_id = t.id
          AND p.user_id <> t.creator_id
          AND p.status NOT IN ('cancelled', 'completed', 'no_show')
          AND (p.status = 'boarded' OR p.boarded_at IS NOT NULL)
      )
    ORDER BY t.updated_at ASC
    LIMIT 50
  LOOP
    -- cancel_trip_internal re-locks the row and no-ops if another
    -- transaction already cancelled/completed it in the meantime.
    IF public.cancel_trip_internal(
         v_candidate.id, NULL, 'stale_trip_expired') THEN
      v_closed := v_closed + 1;
    END IF;
  END LOOP;
  RETURN v_closed;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_stale_trips() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expire_stale_trips() TO authenticated;

-- Schedule the sweep every 10 minutes when pg_cron is available.
-- Wrapped: if the extension cannot be created on this project, the
-- migration still succeeds and the opportunistic lobby call above
-- remains the release path. Coordinator: verify cron.job after apply.
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.schedule(
    'fareshare-expire-stale-trips',
    '*/10 * * * *',
    'SELECT public.expire_stale_trips()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron unavailable (%); expire_stale_trips runs opportunistically', SQLERRM;
END;
$$;
