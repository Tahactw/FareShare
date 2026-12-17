-- Issue #852 (2026-12-17, Remy remy-work): restore searching intent on leave.
-- reserve_trip_seat flips the rider's commute_intents row to 'matched'
-- and find_matching_trips only matches 'searching' intents, but
-- leave_trip never restored any participant's intent -- not for a
-- member leaving, not on creator transfer/empty-cancel, and not for
-- riders cancelled when the driver leaves a driver_carpool trip. The
-- only restoring function was cancel_trip_reservation, which no client
-- code calls, so a rider who left (or whose driver cancelled) kept a
-- permanently 'matched' intent and silently stopped being matchable.
--
-- Fix: leave_trip (otherwise byte-identical to 20261211130000) calls
-- restore_intent_after_leave for every participant it cancels:
-- all active participants in the driver-cancel branch, the leaver in
-- the creator and member branches. The helper reuses the guarded
-- shape from cancel_trip_reservation (own intent only, only from
-- 'matched', never a second 'searching' intent for the same user --
-- partial unique index idx_one_active_intent_per_user), with two
-- hardening details:
--   1. An intent whose expires_at already passed becomes 'expired',
--      not 'searching': a dead searching row would block the user
--      from creating a fresh intent (unique index) while matching
--      nothing.
--   2. unique_violation is caught per intent: intent creation is a
--      direct client INSERT with no per-user advisory lock, so a
--      rider can create a newer searching intent concurrently with
--      the leave; that must never roll back the leave/cancellation
--      (the user already has a searching intent, which is the goal).
-- guard_intent_update bypasses current_user='postgres', and both
-- functions are SECURITY DEFINER owned by postgres, so the
-- matched->searching transition is allowed here and nowhere else.
-- Seat restoration, notifications, and transfer behavior unchanged.
--
-- Coordinator applies this to Supabase (Management API); merging the
-- file alone changes nothing live.

CREATE OR REPLACE FUNCTION public.restore_intent_after_leave(
  p_user_id TEXT,
  p_intent_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL OR p_intent_id IS NULL THEN
    RETURN;
  END IF;
  BEGIN
    UPDATE public.commute_intents
    SET status = CASE
          WHEN expires_at > now() THEN 'searching'
          ELSE 'expired'
        END
    WHERE id = p_intent_id
      AND user_id = p_user_id
      AND status = 'matched'
      AND (
        expires_at <= now()
        OR NOT EXISTS (
          SELECT 1 FROM public.commute_intents AS other
          WHERE other.user_id = p_user_id
            AND other.status = 'searching'
            AND other.id <> p_intent_id
        )
      );
  EXCEPTION WHEN unique_violation THEN
    -- A newer searching intent won the race; leave the matched row.
    NULL;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_intent_after_leave(TEXT, UUID)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.leave_trip(p_trip_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_trip public.trips%ROWTYPE;
  v_next TEXT;
  v_name TEXT;
  v_next_name TEXT;
  v_leaver_role TEXT;
  v_leaver_seats_reserved INTEGER;
  v_leaver_intent_id UUID;
  v_cancelled RECORD;
  v_restore_seats INTEGER := 0;
  v_notify_ids TEXT[];
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_uid));

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.status NOT IN ('matching', 'locked') THEN
    RAISE EXCEPTION 'trip_not_open';
  END IF;

  SELECT full_name INTO v_name FROM public.user_profiles WHERE user_id = v_uid;

  SELECT role, seats_reserved, intent_id
  INTO v_leaver_role, v_leaver_seats_reserved, v_leaver_intent_id
  FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  -- Driverless carpool: without the driver there is no car, so the trip
  -- cannot transfer to a rider. Cancel trip + all active participants.
  IF v_trip.trip_mode = 'driver_carpool'
     AND (v_trip.creator_id = v_uid OR v_leaver_role = 'driver') THEN
    IF v_trip.creator_id <> v_uid AND v_leaver_role IS NULL THEN
      RAISE EXCEPTION 'not_a_member';
    END IF;
    -- Snapshot the riders being cancelled (everyone active except the
    -- departing driver) BEFORE any status flips, while the trip row
    -- lock is held. DISTINCT: duplicate participant rows must not
    -- double-notify.
    SELECT COALESCE(ARRAY_AGG(DISTINCT user_id), ARRAY[]::TEXT[])
    INTO v_notify_ids
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    -- Restore every cancelled participant's intent (#852) while the
    -- active rows are still identifiable; the whole leave is one
    -- transaction, so nothing is visible until commit.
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
    -- Cancel the TRIP first: push_on_participant_left re-reads the trip
    -- and no-ops when it is not matching/locked, so cancelling the
    -- riders below no longer fires a spurious 'left' notification to
    -- the departing driver for every rider (the old order did).
    UPDATE public.trips SET status = 'cancelled', updated_at = now()
    WHERE id = p_trip_id;
    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = now()
    WHERE trip_id = p_trip_id
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_uid, 'system',
      COALESCE(v_name, 'السائق') || ' خرج من الجروب، والمشوار اتلغى عشان مفيش عربية');
    -- The cancelled riders cannot read that system message (chat RLS
    -- needs an active participant row), so tell them directly:
    -- inbox + push via notify_push (exception-isolated there, so a
    -- push failure never rolls back the cancellation). Deep link to
    -- /trips/mine/ — the cancelled lobby is a dead end.
    IF CARDINALITY(v_notify_ids) > 0 THEN
      PERFORM public.notify_push(
        v_notify_ids,
        'المشوار اتلغى 🚫',
        COALESCE(v_name, 'السائق') || ' خرج من الجروب، ومشوار ' ||
          v_trip.destination_label || ' اتلغى عشان مفيش عربية. دوّر على مشوار تاني!',
        '/trips/mine/',
        'trip-' || p_trip_id,
        'trip_cancelled',
        p_trip_id
      );
    END IF;
    RETURN 'cancelled_driver_left';
  END IF;

  IF v_trip.creator_id = v_uid THEN
    SELECT user_id INTO v_next
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show')
    ORDER BY created_at ASC, id ASC
    LIMIT 1;

    IF v_leaver_role IS NOT NULL AND v_leaver_role IS DISTINCT FROM 'driver' THEN
      v_restore_seats := coalesce(v_leaver_seats_reserved, 0);
    END IF;

    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = now()
    WHERE trip_id = p_trip_id AND user_id = v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    PERFORM public.restore_intent_after_leave(v_uid, v_leaver_intent_id);

    IF v_next IS NULL THEN
      UPDATE public.trips SET status = 'cancelled', updated_at = now()
      WHERE id = p_trip_id;
      RETURN 'cancelled_empty';
    END IF;

    SELECT full_name INTO v_next_name FROM public.user_profiles WHERE user_id = v_next;
    UPDATE public.trips
    SET creator_id = v_next,
        seats_available = LEAST(total_seats, seats_available + v_restore_seats),
        updated_at = now()
    WHERE id = p_trip_id;
    UPDATE public.trip_participants SET role = 'split_host'
    WHERE trip_id = p_trip_id AND user_id = v_next;

    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_next, 'system',
      COALESCE(v_name, 'صاحب الجروب') || ' خرج من الجروب، و' ||
      COALESCE(v_next_name, 'أقرب عضو') || ' بقى أدمن الجروب 👑');
    RETURN 'transferred';
  END IF;

  IF v_leaver_role IS NOT NULL AND v_leaver_role IS DISTINCT FROM 'driver' THEN
    v_restore_seats := v_leaver_seats_reserved;
  END IF;

  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now()
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status NOT IN ('cancelled', 'completed', 'no_show');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;
  PERFORM public.restore_intent_after_leave(v_uid, v_leaver_intent_id);
  UPDATE public.trips
  SET seats_available = LEAST(total_seats, seats_available + v_restore_seats),
      updated_at = now()
  WHERE id = p_trip_id;
  INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
  VALUES (p_trip_id, v_uid, 'system',
    COALESCE(v_name, 'عضو') || ' خرج من الجروب');
  RETURN 'left';
END;
$$;

REVOKE ALL ON FUNCTION public.leave_trip(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_trip(UUID) TO authenticated;
