-- Driver trip seat price required (pr-watch 2026-12-17, fresh hunt).
--
-- Both client publish flows require a seat price > 0 (<= 5000 EGP):
-- commute/new («اكتب سعر كرسي أكبر من صفر») and the matches driver
-- offer. But trips.price_per_seat_egp is nullable (rider_split trips
-- legitimately carry no price -- their money stays outside the app)
-- with only a 0..5000 CHECK, and guard_trip_write's driver_carpool
-- INSERT branch never required a price. A direct PostgREST insert (or
-- any future/buggy client) by a verified, subscribed driver therefore
-- published a matching driver trip with price NULL or 0: home sonar,
-- the info sheet and the join button all hide a falsy price (the trip
-- looks free / price-less), the summary share computes seats x 0, and
-- guard_settlement_insert server-computes a 0 gross -- riders join
-- expecting no fare and the driver earns nothing recorded, with the
-- fare dispute landing at drop-off. The trip also occupies sonar and
-- the one-active-trip slot.
--
-- The room path had the same hole: post_driver_offer raised only on
-- p_price < 0 (NULL passes, 0 passes), and convert_room_to_trip copied
-- offer_price_egp into the trip as postgres (guard bypass), re-checking
-- only v_price < 0 / NaN.
--
-- Fix: guard_trip_write driver_carpool INSERT raises
-- driver_price_required on NULL/<=0 (admin/service bypass above the
-- INSERT branch unchanged; rider_split untouched); post_driver_offer
-- rejects NULL/<=0/>5000/NaN with the same code; convert re-validates
-- the stored offer price before inserting. NaN needs no guard-side
-- check on trips: the 0..5000 CHECK already rejects it (Postgres
-- sorts NaN above every number, so BETWEEN fails). Function bodies
-- otherwise verbatim from 20261217073000 (guard_trip_write) and
-- 20261217060000 (post_driver_offer, convert_room_to_trip).
-- Live at fix time: 1 driver trip (price > 0), 1 rider_split
-- (price NULL, legitimate) -- preventive, no bad rows to heal.
-- Gemini web2api was down (502 x2) at audit time; no design decision
-- is involved -- the client rule already defines price > 0.

CREATE OR REPLACE FUNCTION public.guard_trip_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  v_vehicle_seats INT;
  v_driver_status TEXT;
BEGIN
  -- Vehicle identity snapshot (2026-12-17): freeze the car riders will
  -- be shown at publish time, server-side, for EVERY insert path
  -- (client, room-convert, service) — before the admin/service bypass
  -- below. Client-supplied snapshot values are always overwritten.
  IF TG_OP = 'INSERT' THEN
    IF NEW.trip_mode = 'driver_carpool' AND NEW.vehicle_id IS NOT NULL THEN
      SELECT v.make, v.model, v.model_year, v.color, v.plate_number
        INTO NEW.vehicle_make, NEW.vehicle_model, NEW.vehicle_model_year,
             NEW.vehicle_color, NEW.vehicle_plate_number
        FROM public.vehicles v
       WHERE v.id = NEW.vehicle_id;
    ELSE
      NEW.vehicle_make := NULL;
      NEW.vehicle_model := NULL;
      NEW.vehicle_model_year := NULL;
      NEW.vehicle_color := NULL;
      NEW.vehicle_plate_number := NULL;
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND public.current_auth_user_id() IS NOT NULL AND NOT public.current_user_is_admin() THEN
    PERFORM set_config('fareshare.creation_guard', 'on', true);
    PERFORM public.check_and_log_creation(NEW.creator_id, 'trip');
    PERFORM set_config('fareshare.creation_guard', 'off', true);
  END IF;
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'matching';
    NEW.created_at := now();
    NEW.updated_at := now();
    IF NEW.departure_window_start < now() - interval '1 hour'
       OR NEW.departure_window_start > now() + interval '7 days' THEN
      RAISE EXCEPTION 'invalid_trip_window' USING ERRCODE = '23514';
    END IF;
    IF NEW.seats_available < 0 OR NEW.seats_available > NEW.total_seats
       OR coalesce(NEW.price_per_seat_egp, 0) < 0
       OR coalesce(NEW.estimated_total_fare_egp, 0) < 0
       OR NEW.departure_window_end <= NEW.departure_window_start THEN
      RAISE EXCEPTION 'invalid_trip' USING ERRCODE = '23514';
    END IF;
    IF NEW.trip_mode = 'driver_carpool' THEN
      -- Seat price required (2026-12-17): both publish flows require
      -- price > 0, but the column is nullable (rider_split) with CHECK
      -- 0..5000, so a direct insert could publish a priceless driver
      -- trip -- sonar/sheet/join hide a falsy price and summary +
      -- settlement compute a 0 share. NaN cannot reach here: the
      -- 0..5000 CHECK rejects it (NaN sorts above every number).
      IF NEW.price_per_seat_egp IS NULL OR NEW.price_per_seat_egp <= 0 THEN
        RAISE EXCEPTION 'driver_price_required' USING ERRCODE = '23514';
      END IF;
      -- All passenger seats start open at publish (2026-12-17): the
      -- driver's own participant row is not a passenger seat, and both
      -- publish flows insert seats_available = total_seats. Pin it so a
      -- direct insert cannot publish a silently under-filled car.
      NEW.seats_available := NEW.total_seats;
      -- Verified driver (2026-12-17): vehicle + subscription were checked
      -- but not user_profiles.driver_status, so a revoked/never-verified
      -- driver with a verified car and active subscription could publish
      -- (stale tab / direct PostgREST) a trip reserve_trip_seat then
      -- rejects for every rider (driver_car_under_review) — a dead trip
      -- occupying sonar and the one-active-trip slot. Room offer/convert
      -- already check this; direct INSERT now matches. Checked first
      -- (fail fast, profile -> vehicle lock order), FOR SHARE serializes
      -- against a concurrent admin revoke flip.
      SELECT up.driver_status INTO v_driver_status
      FROM public.user_profiles up
      WHERE up.user_id = NEW.creator_id
      FOR SHARE;
      IF NOT FOUND OR v_driver_status IS DISTINCT FROM 'verified' THEN
        RAISE EXCEPTION 'verified_driver_required' USING ERRCODE = '23514';
      END IF;
      -- Lock the car row for the rest of the transaction (20261217024000):
      -- a concurrent seat-count reduction must not slip between this
      -- capacity read and the trip insert.
      SELECT v.max_passenger_seats INTO v_vehicle_seats
      FROM public.vehicles v
      WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.creator_id
        AND v.verification_status = 'verified'
      FOR SHARE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
      IF NEW.total_seats > v_vehicle_seats THEN
        RAISE EXCEPTION 'seats_exceed_vehicle_capacity' USING ERRCODE = '23514';
      END IF;
      IF NOT public.has_active_driver_subscription(NEW.creator_id) THEN
        RAISE EXCEPTION 'driver_subscription_required' USING ERRCODE = '23514';
      END IF;
    ELSE
      NEW.vehicle_id := NULL;
      -- Rider-split group is exactly 4 slots (2026-12-17): total_seats
      -- CHECK 1..6 exists for driver cars, but nothing pinned a direct
      -- rider_split insert to 4 — total_seats=6/seats_available=5 let
      -- reserve_trip_seat (seats_available-only check) admit 6 seats
      -- into a 4-slot lobby/fare split. Host takes at least 1 seat, so
      -- at most 3 start open; guard_participant_insert reconciles the
      -- exact remainder when the host row lands. Room-convert inserts
      -- locked splits as postgres and bypasses above, unchanged.
      NEW.total_seats := 4;
      NEW.seats_available := LEAST(NEW.seats_available, 3);
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.campus_meetup_points mp
      WHERE mp.id = NEW.meetup_point_id AND mp.campus_id = NEW.campus_id
        AND mp.is_active
    ) THEN
      RAISE EXCEPTION 'invalid_meetup_point' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE: only meetup point (same campus, active) and forward status.
  NEW.id := OLD.id;
  NEW.campus_id := OLD.campus_id;
  NEW.creator_id := OLD.creator_id;
  NEW.trip_mode := OLD.trip_mode;
  NEW.vehicle_id := OLD.vehicle_id;
  NEW.vehicle_make := OLD.vehicle_make;
  NEW.vehicle_model := OLD.vehicle_model;
  NEW.vehicle_model_year := OLD.vehicle_model_year;
  NEW.vehicle_color := OLD.vehicle_color;
  NEW.vehicle_plate_number := OLD.vehicle_plate_number;
  NEW.destination_label := OLD.destination_label;
  NEW.destination_point := OLD.destination_point;
  NEW.route_polyline := OLD.route_polyline;
  NEW.estimated_distance_km := OLD.estimated_distance_km;
  NEW.departure_window_start := OLD.departure_window_start;
  NEW.departure_window_end := OLD.departure_window_end;
  NEW.max_wait_minutes := OLD.max_wait_minutes;
  NEW.total_seats := OLD.total_seats;
  -- Seat reconcile (2026-12-17): guard_participant_insert sets this
  -- transaction-local GUC to write the exact seats_available remainder
  -- when the creator's host/driver row lands; every other non-admin
  -- update keeps seats_available pinned. PostgREST cannot set custom
  -- GUCs, so direct API updates cannot reach this branch.
  IF coalesce(current_setting('fareshare.seat_reconcile', true), '') <> 'on' THEN
    NEW.seats_available := OLD.seats_available;
  END IF;
  NEW.gender_policy := OLD.gender_policy;
  NEW.price_per_seat_egp := OLD.price_per_seat_egp;
  NEW.estimated_total_fare_egp := OLD.estimated_total_fare_egp;
  NEW.actual_total_fare_egp := OLD.actual_total_fare_egp;
  NEW.boarding_pin := OLD.boarding_pin;
  NEW.share_token := OLD.share_token;
  NEW.created_at := OLD.created_at;
  IF NEW.meetup_point_id IS DISTINCT FROM OLD.meetup_point_id
     AND NOT EXISTS (
       SELECT 1 FROM public.campus_meetup_points mp
       WHERE mp.id = NEW.meetup_point_id AND mp.campus_id = OLD.campus_id
         AND mp.is_active
     ) THEN
    NEW.meetup_point_id := OLD.meetup_point_id;
  END IF;
  IF NOT (
    NEW.status = OLD.status
    OR (OLD.status = 'matching' AND NEW.status IN ('locked', 'cancelled'))
    OR (OLD.status = 'locked' AND NEW.status IN ('boarding', 'cancelled'))
    OR (OLD.status = 'boarding' AND NEW.status = 'in_progress')
    OR (OLD.status = 'in_progress' AND NEW.status = 'completed')
  ) THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$function$;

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
  -- Price required (2026-12-17): NULL/0 passed the old p_price < 0
  -- check (NULL comparison is not true) and convert copied the
  -- priceless offer into a driver trip. Mirror the client rule
  -- (price > 0, <= 5000) at the API boundary.
  IF p_price IS NULL OR p_price <= 0 OR p_price > 5000
     OR p_price = 'NaN'::numeric THEN
    RAISE EXCEPTION 'driver_price_required' USING ERRCODE = '23514';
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
    -- Price re-validation (2026-12-17): a priceless offer row that
    -- predates the post_driver_offer price check must not convert
    -- into a driver trip with NULL/0 seat price.
    IF v_seats IS NULL OR v_seats < 1 OR v_seats > 6
       OR v_price IS NULL OR v_price <= 0 OR v_price > 5000
       OR v_price = 'NaN'::numeric THEN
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
