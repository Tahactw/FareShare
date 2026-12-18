-- Issue #956 (2026-12-18, Agent 1): no participant removal, no
-- no-show recording, participant statuses never closed.
--
-- Verified on main: kick_member is departure-rooms only; lobby block
-- only hides messages. Nobody writes participant completed/no_show;
-- no_show_count has no writer except zeroing/pinning guards.
-- Settlement/rating already read boarded/completed/no_show
-- (20261217220000, rating gate), summary already renders them.
--
-- Fix:
--   1. remove_trip_participant(p_trip_id, p_user_id): creator-only,
--      trip in matching/locked/boarding, target confirmed/
--      arrived_meetup only. Boarded passengers and the creator can
--      never be removed; in_progress/completed trips are closed to
--      removal. Seat released immediately, intent restored, removed
--      person notified with a respectful reason + next step, system
--      message in lobby. Rejoining the same trip afterwards is
--      blocked (reserve_trip_seat raises 'removed_from_trip' when
--      cancellation_reason='removed_by_creator'; voluntary leave
--      sets no such reason and can still rejoin).
--   2. Completion trigger (AFTER UPDATE on trips, status ->
--      completed): atomically closes every participant exactly once
--      (the transition can only happen once through guard_trip_write):
--        boarded / boarded_at set        -> completed
--        creator/driver/split_host row   -> completed (never no-show)
--        confirmed (never arrived)       -> no_show, no_show_count +1
--        arrived_meetup, never boarded   -> cancelled
--          (reason 'arrived_not_boarded', NO count: they showed up;
--          documented criteria decision for Dash to confirm)
--        requested                       -> cancelled
--      Settlement payer gate (boarded/completed) and rating are
--      preserved: boarded riders become completed, which both
--      already accept.
-- Coordinator applies to Supabase; merging alone changes nothing.

CREATE OR REPLACE FUNCTION public.remove_trip_participant(
  p_trip_id UUID,
  p_user_id TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_trip public.trips%ROWTYPE;
  v_target public.trip_participants%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  -- Serialize against the target's own leave/reserve (same user lock).
  PERFORM pg_advisory_xact_lock(hashtext(p_user_id));

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.creator_id <> v_uid THEN
    RAISE EXCEPTION 'not_trip_creator';
  END IF;
  IF v_trip.status NOT IN ('matching', 'locked', 'boarding') THEN
    RAISE EXCEPTION 'trip_not_open';
  END IF;
  IF p_user_id = v_trip.creator_id THEN
    RAISE EXCEPTION 'cannot_remove_creator';
  END IF;

  SELECT * INTO v_target FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = p_user_id
  FOR UPDATE;
  IF NOT FOUND
     OR v_target.status NOT IN ('confirmed', 'arrived_meetup') THEN
    -- Boarded (or already closed) participants cannot be removed.
    RAISE EXCEPTION 'participant_not_removable';
  END IF;
  IF v_target.boarded_at IS NOT NULL THEN
    RAISE EXCEPTION 'participant_not_removable';
  END IF;

  PERFORM public.restore_intent_after_leave(p_user_id, v_target.intent_id);
  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now(),
      cancellation_reason = 'removed_by_creator'
  WHERE id = v_target.id;
  IF v_target.role <> 'driver' THEN
    UPDATE public.trips
    SET seats_available = LEAST(total_seats,
                                seats_available + v_target.seats_reserved),
        updated_at = now()
    WHERE id = p_trip_id;
  END IF;
  INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
  VALUES (p_trip_id, v_uid, 'system',
    'منظم المشوار شال مشارك من الجروب، ومكانه بقى فاضي.');
  PERFORM public.notify_push(
    ARRAY[p_user_id],
    'اتشلت من مشوار',
    'منظم مشوار ' || v_trip.destination_label ||
      ' شالك من الجروب قبل التحرك. طلبك رجع للبحث لو لسه صالح، دوّر على مشوار تاني!',
    '/home?browse=1',
    'trip-' || p_trip_id,
    'trip_removed',
    p_trip_id
  );
  RETURN 'removed';
END;
$$;

REVOKE ALL ON FUNCTION public.remove_trip_participant(UUID, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_trip_participant(UUID, TEXT)
  TO authenticated;

-- Close participant statuses atomically at trip completion.
CREATE OR REPLACE FUNCTION public.close_participants_on_trip_completed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_no_show RECORD;
BEGIN
  IF OLD.status = 'completed' OR NEW.status <> 'completed' THEN
    RETURN NEW;
  END IF;

  -- Boarded riders and the host/driver row complete the trip.
  UPDATE public.trip_participants
  SET status = 'completed'
  WHERE trip_id = NEW.id
    AND status NOT IN ('cancelled', 'completed', 'no_show')
    AND (status = 'boarded' OR boarded_at IS NOT NULL
         OR user_id = NEW.creator_id
         OR role IN ('driver', 'split_host'));

  -- Confirmed but never arrived and never boarded: no-show, counted
  -- exactly once (only rows flipped by this statement are counted,
  -- and the completed transition itself can only fire once).
  FOR v_no_show IN
    UPDATE public.trip_participants
    SET status = 'no_show'
    WHERE trip_id = NEW.id
      AND status = 'confirmed'
      AND boarded_at IS NULL
    RETURNING user_id
  LOOP
    UPDATE public.user_profiles
    SET no_show_count = no_show_count + 1
    WHERE user_id = v_no_show.user_id;
  END LOOP;

  -- Arrived at the meetup but never boarded, and stale requests:
  -- closed without a no-show count (they showed up / never confirmed).
  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now(),
      cancellation_reason = CASE
        WHEN status = 'arrived_meetup' THEN 'arrived_not_boarded'
        ELSE 'trip_completed'
      END
  WHERE trip_id = NEW.id
    AND status IN ('arrived_meetup', 'requested');

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.close_participants_on_trip_completed()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS close_participants_on_completed ON public.trips;
CREATE TRIGGER close_participants_on_completed
AFTER UPDATE OF status ON public.trips
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'completed')
EXECUTE FUNCTION public.close_participants_on_trip_completed();

-- reserve_trip_seat: identical to 20261218030000 plus the
-- removed-from-trip rejoin block.
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL,
  p_replace_trip_id UUID DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user_id TEXT := public.current_auth_user_id();
  v_trip public.trips;
  v_profile public.user_profiles;
  v_participant public.trip_participants;
  v_intent public.commute_intents;
  v_creator_gender public.user_profiles.gender%TYPE;
  v_vehicle_status TEXT;
  v_creator_driver_status TEXT;
  v_active_trip_id UUID;
  v_replace_trip public.trips;
  v_replace_participant public.trip_participants;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  IF p_seats IS NULL OR p_seats < 1 OR p_seats > 3 THEN
    RAISE EXCEPTION 'Seats must be between 1 and 3';
  END IF;

  -- Serialize this user's reservations/room conversions (U -> trip).
  PERFORM pg_advisory_xact_lock(hashtext(v_user_id));

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF NOT FOUND OR v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching' THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;

  IF v_trip.departure_window_end < NOW() THEN
    RAISE EXCEPTION 'Trip departure window has ended';
  END IF;

  IF v_trip.seats_available < p_seats THEN
    RAISE EXCEPTION 'Insufficient seats available';
  END IF;

  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- One active trip per user (#954): reject if the caller is creator
  -- of, or an active participant on, ANOTHER live trip. "Live" mirrors
  -- guard_one_active_trip exactly: boarding/in_progress always,
  -- matching/locked only while the departure window is open. The user
  -- advisory lock above (same key as guard_one_active_trip/leave_trip)
  -- serializes concurrent bookings, so two simultaneous reserves on
  -- different trips produce exactly one winner. The target trip is
  -- excluded, preserving same-trip multi-seat and rejoin-after-leave.
  -- p_replace_trip_id names the one trip the caller explicitly wants
  -- to switch away from; it is validated and released below, after
  -- every check on the new trip has passed, in this same transaction
  -- (a failed switch therefore keeps the old seat).
  SELECT t.id INTO v_active_trip_id
  FROM public.trips t
  WHERE t.id <> p_trip_id
    AND (p_replace_trip_id IS NULL OR t.id <> p_replace_trip_id)
    AND (
      t.status IN ('boarding', 'in_progress')
      OR (t.status IN ('matching', 'locked')
          AND t.departure_window_end > NOW())
    )
    AND (
      t.creator_id = v_user_id
      OR EXISTS (
        SELECT 1 FROM public.trip_participants tp
        WHERE tp.trip_id = t.id
          AND tp.user_id = v_user_id
          AND tp.status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded')
      )
    )
  ORDER BY t.created_at ASC
  LIMIT 1;
  IF v_active_trip_id IS NOT NULL THEN
    RAISE EXCEPTION 'already_active_trip:%', v_active_trip_id;
  END IF;

  -- Driver credentials are re-checked at reserve time (2026-12-17):
  -- publishing required a verified driver + verified car, but editing
  -- the car's identity (or an admin revoking vehicle/driver
  -- verification) flips it back to pending/rejected while the trip
  -- stays 'matching' — without this gate the trip keeps selling seats
  -- against the publish-time snapshot of a car that is no longer
  -- verified. FOR SHARE serializes against the concurrent identity
  -- edit / admin flip (their UPDATE takes the row lock; the waiting
  -- side re-reads under READ COMMITTED). Existing participants,
  -- chat and tracking are untouched; subscription state is
  -- deliberately not re-checked (cancelling leaves a live trip
  -- untouched by product decision).
  IF v_trip.trip_mode = 'driver_carpool' THEN
    SELECT v.verification_status INTO v_vehicle_status
    FROM public.vehicles v
    WHERE v.id = v_trip.vehicle_id
      AND v.driver_id = v_trip.creator_id
    FOR SHARE;
    SELECT up.driver_status INTO v_creator_driver_status
    FROM public.user_profiles up
    WHERE up.user_id = v_trip.creator_id
    FOR SHARE;
    IF v_vehicle_status IS DISTINCT FROM 'verified'
       OR v_creator_driver_status IS DISTINCT FROM 'verified' THEN
      RAISE EXCEPTION 'driver_car_under_review';
    END IF;
  END IF;

  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- A block in either direction with the creator OR any active
  -- participant bars the reservation.
  IF public.users_have_block(v_user_id, v_trip.creator_id) OR EXISTS (
    SELECT 1
    FROM public.trip_participants tp
    JOIN public.user_blocks b
      ON (b.blocker_id = v_user_id AND b.blocked_id = tp.user_id)
      OR (b.blocker_id = tp.user_id AND b.blocked_id = v_user_id)
    WHERE tp.trip_id = p_trip_id
      AND tp.user_id <> v_user_id
      AND tp.status NOT IN ('cancelled', 'completed', 'no_show')
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  IF p_intent_id IS NOT NULL THEN
    -- Lock the intent row: one searching intent, one spend.
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id FOR UPDATE;
    IF NOT FOUND OR v_intent.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Commute intent not owned by the caller';
    END IF;
    IF v_intent.status <> 'searching' THEN
      RAISE EXCEPTION 'Commute intent is no longer searching';
    END IF;
    -- Expired intents cannot be booked with (#955), even via direct
    -- API. Same effective-expiry definition as find_matching_trips;
    -- the intent row lock above serializes this against a concurrent
    -- expire_my_searching_intent, so exactly one of them wins.
    IF LEAST(COALESCE(v_intent.expires_at, v_intent.departure_window_end),
             COALESCE(v_intent.departure_window_end, v_intent.expires_at)) <= NOW() THEN
      RAISE EXCEPTION 'intent_expired';
    END IF;
    SELECT gender INTO v_creator_gender FROM public.user_profiles WHERE user_id = v_trip.creator_id;
    IF v_intent.gender_policy = 'female_only' AND v_creator_gender IS DISTINCT FROM 'female' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
    IF v_intent.gender_policy = 'male_only' AND v_creator_gender IS DISTINCT FROM 'male' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
  END IF;

  -- Atomic switch (#954): every check on the new trip has passed, so
  -- now release the old booking in the same transaction. Only a plain
  -- participant can switch; a creator/driver must leave their own
  -- trip first (transfer/driver-cancel semantics live in leave_trip).
  IF p_replace_trip_id IS NOT NULL THEN
    IF p_replace_trip_id = p_trip_id THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    SELECT * INTO v_replace_trip FROM public.trips
    WHERE id = p_replace_trip_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'replace_trip_not_found';
    END IF;
    IF v_replace_trip.creator_id = v_user_id THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    SELECT * INTO v_replace_participant
    FROM public.trip_participants
    WHERE trip_id = p_replace_trip_id AND user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND
       OR v_replace_participant.status NOT IN ('requested', 'confirmed', 'arrived_meetup') THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    -- Restore the old trip's seats (rider rows only; a driver/host row
    -- never decremented seats_available) and restore the old intent.
    IF v_replace_participant.role <> 'driver' THEN
      UPDATE public.trips
      SET seats_available = LEAST(total_seats,
                                  seats_available + v_replace_participant.seats_reserved),
          updated_at = NOW()
      WHERE id = p_replace_trip_id;
    END IF;
    PERFORM public.restore_intent_after_leave(
      v_user_id, v_replace_participant.intent_id);
    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = NOW(),
        cancellation_reason = 'switched_trip'
    WHERE id = v_replace_participant.id;
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_replace_trip_id, v_user_id, 'system',
      'طالب بدّل مشواره وساب الجروب، ومكانه بقى فاضي.');
  END IF;

  UPDATE public.trips
  SET seats_available = seats_available - p_seats,
      updated_at = NOW()
  WHERE id = p_trip_id;

  SELECT * INTO v_participant
  FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = v_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_participant.status <> 'cancelled' THEN
      RAISE EXCEPTION 'Already reserved a seat on this trip';
    END IF;
    -- Removed by the creator (#956): cannot rejoin the same trip.
    -- Leaving voluntarily sets no such reason, so normal rejoin after
    -- leave is unaffected.
    IF v_participant.cancellation_reason = 'removed_by_creator' THEN
      RAISE EXCEPTION 'removed_from_trip';
    END IF;

    UPDATE public.trip_participants
    SET intent_id = p_intent_id,
        seats_reserved = p_seats,
        dropoff_label = p_dropoff_label,
        role = 'rider',
        status = 'confirmed',
        arrived_at = NULL,
        boarded_at = NULL,
        cancelled_at = NULL,
        cancellation_reason = NULL
    WHERE id = v_participant.id
    RETURNING * INTO v_participant;
  ELSE
    INSERT INTO public.trip_participants (trip_id, user_id, intent_id, role, seats_reserved, dropoff_label, status)
    VALUES (p_trip_id, v_user_id, p_intent_id, 'rider', p_seats, p_dropoff_label, 'confirmed')
    RETURNING * INTO v_participant;
  END IF;

  IF p_intent_id IS NOT NULL THEN
    UPDATE public.commute_intents SET status = 'matched'
    WHERE id = p_intent_id AND user_id = v_user_id AND status = 'searching';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Commute intent is no longer searching';
    END IF;
  END IF;

  RETURN v_participant;
END;
$$;
