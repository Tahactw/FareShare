-- Direct reserve cancels the caller's waitlist row (remy-work
-- 2026-12-18 13:29, fresh audit hunt; Gemini web2api upstream 401
-- known/reported, NO copy/design change).
--
-- Verified on main (reserve_trip_seat as of 20261218210000, zero
-- trip_waitlist references): join_waitlist enforces one-active-wait
-- and no waiting while on a live trip, and offer_next_waitlisted
-- skips (but keeps) ineligible waiters -- yet the direct booking
-- path never cancelled an existing wait. UI-reachable: waitlist a
-- full trip from the home card, then reserve a different trip with
-- seats from another card. The rider stayed head of the first
-- queue while ineligible: its freed seat was skipped over and left
-- publicly reservable (stealable ahead of the queue, the bypass
-- 20261218210000 closed for the switch path), nothing re-offered
-- the 'waiting' row after they later left the booked trip, and the
-- stale row blocked joining any other waitlist (one-active-wait
-- unique index) until the trip closed. Offered variant: the held
-- seat stayed locked for the full 90s although accept would then
-- fail the one-active check.
--
-- Fix: reserve_trip_seat identical to 20261218210000 plus, after
-- the booking + intent spend are written, cancel the caller's
-- active waitlist rows (waiting or offered, any trip); an offered
-- hold is restored and passed to the next waiter via
-- offer_next_waitlisted in the same transaction. Runs last so no
-- later raise can roll back an offer whose push already went out.
-- accept_waitlist_offer identical to 20261218120000 except it
-- marks its row 'accepted' BEFORE calling reserve (rollback on
-- reserve failure restores the live offer), so reserve's cancel
-- loop never double-releases the accept path's hold. Trip creation
-- while waitlisted is the same class but creating-while-participant
-- is documented deliberate policy (20261218090000) -- out of scope.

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
  v_wait RECORD;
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
    -- Switching away is a leave: mirror leave_trip's status gate.
    -- Without it a confirmed-but-unboarded rider could switch out of
    -- a boarding/in_progress trip (escaping the no-show close-out and
    -- inflating seats_available mid-trip) or out of a completed/
    -- cancelled one. already_active_trip keeps the UI honest: the
    -- caller is still on that trip.
    IF v_replace_trip.status NOT IN ('matching', 'locked') THEN
      RAISE EXCEPTION 'already_active_trip:%', p_replace_trip_id;
    END IF;
    SELECT * INTO v_replace_participant
    FROM public.trip_participants
    WHERE trip_id = p_replace_trip_id AND user_id = v_user_id
    FOR UPDATE;
    IF NOT FOUND
       OR v_replace_participant.boarded_at IS NOT NULL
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

  -- Booking a seat ends any wait (2026-12-18): join_waitlist refuses
  -- riders on a live trip, but the direct reserve path never
  -- cancelled an existing waitlist row -- a rider waitlisted on
  -- full trip B who reserved trip A stayed head of B's queue while
  -- ineligible, so offer_next_waitlisted skipped them and B's freed
  -- seat sat publicly reservable (stealable ahead of the queue) and
  -- stranded (nothing re-offers a 'waiting' row when they later
  -- leave A), while the stale row blocked joining any other
  -- waitlist. An 'offered' row on another trip also locked that
  -- seat for the full 90s hold. Cancel the caller's active rows
  -- now that the booking is written; restore an offered hold and
  -- pass that seat to the next waiter. accept_waitlist_offer marks
  -- its own row 'accepted' before calling reserve (a reserve
  -- failure rolls that back), so this loop never double-releases
  -- the accept path's hold. The per-user advisory lock above
  -- serializes this against join/leave/accept for the same user.
  FOR v_wait IN
    SELECT id, trip_id, status, seats_needed
    FROM public.trip_waitlist
    WHERE user_id = v_user_id AND status IN ('waiting', 'offered')
    FOR UPDATE
  LOOP
    UPDATE public.trip_waitlist
    SET status = 'cancelled', offer_expires_at = NULL, updated_at = NOW()
    WHERE id = v_wait.id;
    IF v_wait.status = 'offered' THEN
      UPDATE public.trips
      SET seats_available = LEAST(total_seats,
                                  seats_available + v_wait.seats_needed),
          updated_at = NOW()
      WHERE id = v_wait.trip_id;
      PERFORM public.offer_next_waitlisted(v_wait.trip_id);
    END IF;
  END LOOP;

  -- The seat freed on the old trip goes to its waitlist first
  -- (#957), exactly like leave_trip/removal: without this the freed
  -- seat sat in seats_available for any direct reserve to steal
  -- ahead of the queue. Runs last, after the new booking and intent
  -- spend are written, so no later raise can roll back an offer
  -- whose push already went out. The old trip row lock is already
  -- held from the switch block above.
  IF p_replace_trip_id IS NOT NULL THEN
    PERFORM public.offer_next_waitlisted(p_replace_trip_id);
  END IF;

  RETURN v_participant;
END;
$$;

CREATE OR REPLACE FUNCTION public.accept_waitlist_offer(p_trip_id UUID)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_row public.trip_waitlist%ROWTYPE;
  v_participant public.trip_participants%ROWTYPE;
  v_destination TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_uid));
  PERFORM 1 FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  SELECT * INTO v_row FROM public.trip_waitlist
  WHERE trip_id = p_trip_id AND user_id = v_uid AND status = 'offered'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_active_offer';
  END IF;
  IF v_row.offer_expires_at <= now() THEN
    -- Pass it on, then tell the caller honestly. (Raising here would
    -- roll back the pass-on, so expire+offer in a subtransaction-safe
    -- way: do the work, return a marker via exception after commit is
    -- impossible — instead raise and let expire_waitlist_offers /
    -- the next seat-freeing event pass it on within a minute.)
    RAISE EXCEPTION 'offer_expired';
  END IF;

  SELECT destination_label INTO v_destination
  FROM public.trips WHERE id = p_trip_id;
  -- Mark accepted BEFORE booking (2026-12-18): reserve_trip_seat now
  -- cancels the caller's active waitlist rows and restores offered
  -- holds, which would double-release this hold if the row were
  -- still 'offered'. Marking first is safe -- any reserve failure
  -- raises and rolls the whole transaction back, restoring the
  -- live offer exactly as before.
  UPDATE public.trip_waitlist
  SET status = 'accepted', offer_expires_at = NULL, updated_at = now()
  WHERE id = v_row.id;
  -- Release the hold, then book through the one true path with all
  -- checks (one-active, gender, blocks, driver verification, intent).
  UPDATE public.trips
  SET seats_available = LEAST(total_seats, seats_available + v_row.seats_needed),
      updated_at = now()
  WHERE id = p_trip_id;
  v_participant := public.reserve_trip_seat(
    p_trip_id, v_row.seats_needed, v_row.intent_id, v_destination, NULL);
  RETURN v_participant;
END;
$$;
