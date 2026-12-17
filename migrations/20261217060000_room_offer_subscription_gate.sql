-- Room driver-offer subscription gate (pr-watch 2026-12-17).
--
-- Gap: post_driver_offer / convert_room_to_trip (SECURITY DEFINER,
-- granted to authenticated) validated verified driver + verified car
-- + seats but never the 200 EGP monthly driver subscription --
-- FareShare's only revenue (Taha 2026-12-15, no commission). Direct
-- driver_carpool inserts are gated by guard_trip_write raising
-- driver_subscription_required, but that trigger early-returns when
-- current_user IN ('postgres','service_role') or admin, and inside
-- SECURITY DEFINER convert_room_to_trip current_user is the function
-- owner (postgres), so the locked driver_carpool trip + confirmed
-- riders were created with no subscription at all. Also reachable
-- in-window: offer posted while subscribed, month rolls or a
-- cancel+refund lands before convert. The client does not call the
-- room RPCs yet (rooms unshipped), so this closes the API-level hole
-- before rooms ship; convert-side check is the load-bearing one.
--
-- Both functions recreated verbatim from their latest definitions
-- (20261211124500_departure_rooms_security.sql) with only the
-- subscription check added: post_driver_offer under the room lock
-- before any mutation, convert_room_to_trip inside the existing
-- driver/car re-validation block. CREATE OR REPLACE preserves owner
-- and grants; search_path / SECURITY DEFINER unchanged.
-- has_active_driver_subscription already requires status='active',
-- starts_at <= now() and expires_at > now(). A cancel committed
-- after this check still leaves the live trip untouched, matching
-- the direct-insert path and the cancel policy.

CREATE OR REPLACE FUNCTION public.post_driver_offer(p_room_id UUID, p_seats INT, p_price NUMERIC)
RETURNS public.departure_room_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_vehicle public.vehicles;
  v_msg public.departure_room_messages;
  v_name TEXT;
BEGIN
  PERFORM public.require_verified_student(v_up);
  IF v_up.driver_status <> 'verified' THEN
    RAISE EXCEPTION 'Only verified drivers can offer a ride';
  END IF;
  IF p_seats < 1 OR p_seats > 6 THEN
    RAISE EXCEPTION 'Seats must be between 1 and 6';
  END IF;
  IF p_price < 0 OR p_price = 'NaN'::numeric THEN
    RAISE EXCEPTION 'Price cannot be negative';
  END IF;

  -- The car itself must be verified (one car per driver), and the offer
  -- cannot promise more seats than the car has.
  SELECT * INTO v_vehicle FROM public.vehicles v WHERE v.driver_id = v_up.user_id;
  IF v_vehicle.id IS NULL OR v_vehicle.verification_status <> 'verified' THEN
    RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
  END IF;
  IF p_seats > v_vehicle.max_passenger_seats THEN
    RAISE EXCEPTION 'Seats exceed vehicle capacity';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_up.user_id));

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF v_room.id IS NULL OR v_room.status <> 'open' OR v_room.expires_at <= now() THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.campus_id <> v_up.campus_id THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;

  -- Subscription gate (20261217060000): the 200 EGP monthly driver
  -- subscription is FareShare's only revenue. Direct trip inserts are
  -- gated by guard_trip_write, but that trigger early-returns for
  -- postgres/service_role, so this SECURITY DEFINER path must check
  -- itself. Checked under the room lock, before any mutation.
  IF NOT public.has_active_driver_subscription(v_up.user_id) THEN
    RAISE EXCEPTION 'driver_subscription_required' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.departure_room_members m
    JOIN public.departure_rooms r ON r.id = m.room_id
    WHERE m.user_id = v_up.user_id AND m.room_id <> p_room_id
      AND r.status = 'open' AND r.expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Already in another room';
  END IF;
  PERFORM public.assert_no_block_with_room(v_up.user_id, p_room_id);
  IF NOT EXISTS (
    SELECT 1 FROM public.departure_room_members m
    WHERE m.room_id = p_room_id AND m.user_id = v_up.user_id
  ) AND (SELECT count(*) FROM public.departure_room_members m WHERE m.room_id = p_room_id) >= 6 THEN
    RAISE EXCEPTION 'Room is full';
  END IF;

  INSERT INTO public.departure_room_members (room_id, user_id, role)
  VALUES (p_room_id, v_up.user_id, 'driver')
  ON CONFLICT (room_id, user_id) DO UPDATE
    SET role = CASE WHEN public.departure_room_members.role = 'admin'
                    THEN 'admin' ELSE 'driver' END;

  v_name := coalesce(split_part(v_up.full_name, ' ', 1), 'سائق');
  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body, offer_seats, offer_price_egp)
  VALUES (
    p_room_id, v_up.user_id, 'driver_offer',
    v_name || ' هوصّلكم بعربيتي — ' || p_seats || ' كراسي × ' || p_price || ' ج للكرسي',
    p_seats, p_price
  )
  RETURNING * INTO v_msg;
  RETURN v_msg;
END;
$$;

CREATE OR REPLACE FUNCTION public.convert_room_to_trip(p_room_id UUID, p_offer_message_id UUID DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_dest geography;
  v_trip_id UUID;
  v_pin TEXT;
  v_vehicle public.vehicles;
  v_offer public.departure_room_messages;
  v_driver_id TEXT;
  v_seats INT;
  v_price NUMERIC;
  v_member_ids TEXT[];
  v_member_ids_after TEXT[];
  v_final_ids TEXT[];
  v_rider RECORD;
  v_rider_count INT := 0;
  v_uid TEXT;
BEGIN
  PERFORM public.require_verified_student(v_up);

  -- Snapshot membership WITHOUT the room lock, take every member's user
  -- lock in sorted order, THEN lock the room. Taking member locks after
  -- the room lock deadlocks against join/offer (U -> room).
  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can start the trip';
  END IF;

  SELECT array_agg(m.user_id ORDER BY m.user_id) INTO v_member_ids
  FROM public.departure_room_members m WHERE m.room_id = p_room_id;
  IF v_member_ids IS NULL THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  FOREACH v_uid IN ARRAY v_member_ids LOOP
    PERFORM pg_advisory_xact_lock(hashtext(v_uid));
  END LOOP;

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can start the trip';
  END IF;
  IF v_room.meetup_point_id IS NULL THEN
    RAISE EXCEPTION 'Room has no meetup point';
  END IF;
  SELECT array_agg(m.user_id ORDER BY m.user_id) INTO v_member_ids_after
  FROM public.departure_room_members m WHERE m.room_id = p_room_id;
  IF v_member_ids_after IS DISTINCT FROM v_member_ids THEN
    RAISE EXCEPTION 'room_membership_changed_retry';
  END IF;

  v_dest := CASE v_room.destination_label
    WHEN 'مدينة نصر' THEN ST_SetSRID(ST_MakePoint(31.326, 30.0566), 4326)::geography
    WHEN 'الكوربة ومصر الجديدة' THEN ST_SetSRID(ST_MakePoint(31.3256, 30.0919), 4326)::geography
    WHEN 'التجمع الخامس' THEN ST_SetSRID(ST_MakePoint(31.4289, 30.0074), 4326)::geography
    WHEN 'المعادي' THEN ST_SetSRID(ST_MakePoint(31.2769, 29.9602), 4326)::geography
    WHEN 'الدقي والزمالك' THEN ST_SetSRID(ST_MakePoint(31.2119, 30.0383), 4326)::geography
    WHEN 'الرحاب' THEN ST_SetSRID(ST_MakePoint(31.4873, 30.0561), 4326)::geography
    WHEN 'مدينتي' THEN ST_SetSRID(ST_MakePoint(31.63, 30.0917), 4326)::geography
    WHEN 'الرحاب ومدينتي' THEN ST_SetSRID(ST_MakePoint(31.4873, 30.0561), 4326)::geography
    WHEN 'العبور' THEN ST_SetSRID(ST_MakePoint(31.4733, 30.2290), 4326)::geography
    ELSE NULL
  END;
  IF v_dest IS NULL THEN
    RAISE EXCEPTION 'Unknown destination zone';
  END IF;

  v_pin := lpad(floor(random() * 10000)::text, 4, '0');

  IF p_offer_message_id IS NOT NULL THEN
    SELECT * INTO v_offer FROM public.departure_room_messages msg
    WHERE msg.id = p_offer_message_id AND msg.room_id = p_room_id AND msg.kind = 'driver_offer';
    IF v_offer.id IS NULL THEN
      RAISE EXCEPTION 'Offer not found in this room';
    END IF;
    v_driver_id := v_offer.sender_id;
    IF NOT EXISTS (
      SELECT 1 FROM public.departure_room_members m
      WHERE m.room_id = p_room_id AND m.user_id = v_driver_id
    ) THEN
      RAISE EXCEPTION 'Offer driver is no longer in this room';
    END IF;
    v_seats := v_offer.offer_seats;
    v_price := v_offer.offer_price_egp;
    IF v_seats < 1 OR v_seats > 6 OR v_price < 0 OR v_price = 'NaN'::numeric THEN
      RAISE EXCEPTION 'driver_offer_stale';
    END IF;

    -- Re-validate the driver and car NOW: status may have been suspended
    -- or the car edited back to pending since the offer was posted.
    IF NOT EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.user_id = v_driver_id AND up.driver_status = 'verified'
    ) THEN
      RAISE EXCEPTION 'driver_offer_stale';
    END IF;
    SELECT * INTO v_vehicle FROM public.vehicles v WHERE v.driver_id = v_driver_id;
    IF v_vehicle.id IS NULL OR v_vehicle.verification_status <> 'verified' THEN
      RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
    END IF;
    IF v_seats > v_vehicle.max_passenger_seats THEN
      RAISE EXCEPTION 'driver_offer_stale';
    END IF;

    -- Subscription gate (20261217060000): re-check at convert time --
    -- the subscription may have expired or been cancelled (refund)
    -- after the offer was posted, and guard_trip_write cannot see
    -- this insert (SECURITY DEFINER current_user = postgres bypass).
    IF NOT public.has_active_driver_subscription(v_driver_id) THEN
      RAISE EXCEPTION 'driver_subscription_required' USING ERRCODE = '23514';
    END IF;

    -- Final participants: driver + earliest riders up to the offered seats.
    SELECT array_agg(x.user_id ORDER BY x.joined_at, x.user_id) INTO v_final_ids
    FROM (
      SELECT m.user_id, m.joined_at FROM public.departure_room_members m
      WHERE m.room_id = p_room_id AND m.user_id <> v_driver_id
      ORDER BY m.joined_at ASC, m.user_id ASC
      LIMIT v_seats
    ) x;
    v_final_ids := array_prepend(v_driver_id, coalesce(v_final_ids, ARRAY[]::TEXT[]));
  ELSE
    SELECT array_agg(m.user_id ORDER BY m.joined_at, m.user_id) INTO v_final_ids
    FROM public.departure_room_members m WHERE m.room_id = p_room_id;
  END IF;

  -- Every final participant: verified, unrestricted, same campus.
  IF EXISTS (
    SELECT 1 FROM unnest(v_final_ids) AS f(user_id)
    LEFT JOIN public.user_profiles up ON up.user_id = f.user_id
    WHERE up.user_id IS NULL
       OR up.student_status <> 'verified'
       OR (up.restricted_until IS NOT NULL AND up.restricted_until > now())
       OR up.campus_id <> v_room.campus_id
  ) THEN
    RAISE EXCEPTION 'room_member_not_eligible';
  END IF;

  -- No blocked pair may be forced into one trip.
  IF EXISTS (
    SELECT 1
    FROM unnest(v_final_ids) AS a(user_id)
    JOIN unnest(v_final_ids) AS b(user_id) ON a.user_id < b.user_id
    JOIN public.user_blocks bl
      ON (bl.blocker_id = a.user_id AND bl.blocked_id = b.user_id)
      OR (bl.blocker_id = b.user_id AND bl.blocked_id = a.user_id)
  ) THEN
    RAISE EXCEPTION 'blocked_member_in_room';
  END IF;

  -- Nobody is force-enrolled while already active in another trip.
  -- (Member user locks + the participant-activation lock trigger make
  -- this check race-free against reserve/direct group creation.)
  IF EXISTS (
    SELECT 1
    FROM unnest(v_final_ids) AS f(user_id)
    JOIN public.trip_participants tp ON tp.user_id = f.user_id
    JOIN public.trips t ON t.id = tp.trip_id
    WHERE tp.status NOT IN ('cancelled', 'completed', 'no_show')
      AND t.status IN ('matching', 'locked', 'boarding', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'already_in_active_trip';
  END IF;

  IF p_offer_message_id IS NOT NULL THEN
    INSERT INTO public.trips (
      campus_id, creator_id, trip_mode, vehicle_id, meetup_point_id,
      destination_label, destination_point,
      departure_window_start, departure_window_end, max_wait_minutes,
      total_seats, seats_available, price_per_seat_egp, status, boarding_pin
    ) VALUES (
      v_room.campus_id, v_driver_id, 'driver_carpool', v_vehicle.id, v_room.meetup_point_id,
      v_room.destination_label, v_dest,
      now(), now() + interval '30 minutes', 15,
      v_seats, v_seats, v_price, 'locked', v_pin
    ) RETURNING id INTO v_trip_id;

    INSERT INTO public.trip_participants (trip_id, user_id, role, seats_reserved, status)
    VALUES (v_trip_id, v_driver_id, 'driver', 1, 'confirmed');

    FOR v_rider IN
      SELECT m.user_id FROM public.departure_room_members m
      WHERE m.room_id = p_room_id AND m.user_id <> v_driver_id
        AND m.user_id = ANY (v_final_ids)
      ORDER BY m.joined_at ASC, m.user_id ASC
    LOOP
      INSERT INTO public.trip_participants (trip_id, user_id, role, seats_reserved, status)
      VALUES (v_trip_id, v_rider.user_id, 'rider', 1, 'confirmed');
      v_rider_count := v_rider_count + 1;
    END LOOP;

    UPDATE public.trips
    SET seats_available = GREATEST(v_seats - v_rider_count, 0)
    WHERE id = v_trip_id;
  ELSE
    INSERT INTO public.trips (
      campus_id, creator_id, trip_mode, meetup_point_id,
      destination_label, destination_point,
      departure_window_start, departure_window_end, max_wait_minutes,
      total_seats, seats_available, status, boarding_pin
    ) VALUES (
      v_room.campus_id, v_up.user_id, 'rider_split', v_room.meetup_point_id,
      v_room.destination_label, v_dest,
      now(), now() + interval '30 minutes', 15,
      array_length(v_final_ids, 1),
      0, 'locked', v_pin
    ) RETURNING id INTO v_trip_id;

    FOR v_rider IN
      SELECT m.user_id FROM public.departure_room_members m
      WHERE m.room_id = p_room_id
      ORDER BY m.joined_at ASC, m.user_id ASC
    LOOP
      INSERT INTO public.trip_participants (trip_id, user_id, role, seats_reserved, status)
      VALUES (
        v_trip_id, v_rider.user_id,
        CASE WHEN v_rider.user_id = v_up.user_id THEN 'split_host' ELSE 'rider' END,
        1, 'confirmed'
      );
    END LOOP;
  END IF;

  -- Consume final participants' searching intents (one per user by
  -- unique index); overflow members keep searching.
  UPDATE public.commute_intents
  SET status = 'matched'
  WHERE user_id = ANY (v_final_ids) AND status = 'searching';

  UPDATE public.departure_rooms
  SET status = 'departed', converted_trip_id = v_trip_id
  WHERE id = p_room_id;

  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (p_room_id, v_up.user_id, 'system', 'اتجمعنا وهنتحرك — الغرفة اتحولت لمشوار');

  RETURN v_trip_id;
END;
$$;
