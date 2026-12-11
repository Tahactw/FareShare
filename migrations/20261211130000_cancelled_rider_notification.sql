-- Cancelled-rider notification gap (credit-burn wave 3, 2026-12-11).
-- When the driver leaves a driver_carpool, leave_trip cancels the trip
-- and every participant — but the riders got NO inbox/push telling them
-- (only a system chat message they can no longer read: chat SELECT RLS
-- requires an active participant row). Worse, cancelling participants
-- while the trip was still 'matching' fired push_on_participant_left
-- per rider, sending the DEPARTING driver a spurious 'left'
-- notification for each cancelled rider.
--
-- Fix, inside the driver-cancel branch of leave_trip only (rest of the
-- function is byte-identical to 20261211124500):
--   1. snapshot active rider ids (excluding the departing driver),
--   2. cancel the trip BEFORE the participants, so the participant-
--      left trigger sees a cancelled trip and no-ops,
--   3. notify_push the riders: Arabic, type 'trip_cancelled',
--      deep link /trips/mine/ (inbox + push in one call).
-- Guards: leave_trip is SECURITY DEFINER (owner postgres), so
-- guard_trip_write / guard_participant_update bypass as before; the
-- reorder changes no guard outcome. Ordinary rider leave on an open
-- trip still notifies the creator 'left' (trip still matching).
--
-- Coordinator applies this to Supabase (Management API); merging the
-- file alone changes nothing live. Suite 08 journey B asserts the new
-- behavior (rider trip_cancelled inbox row, driver gets no new 'left').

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

  SELECT role, seats_reserved
  INTO v_leaver_role, v_leaver_seats_reserved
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
