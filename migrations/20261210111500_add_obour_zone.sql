-- 2026-12-10 ~10:00 EET — Remy — Taha: «ضيف العبور». Obour City joins the
-- destination corridors (7 zones). Client lists updated in home DESTINATIONS
-- and /commute/new CORRIDORS (lat 30.2290, lng 31.4733). This migration only
-- re-creates convert_room_to_trip with the added zone in its coordinate CASE
-- (body otherwise identical to 20261210103000, including SET search_path).
CREATE OR REPLACE FUNCTION public.convert_room_to_trip(p_room_id UUID, p_offer_message_id UUID DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
-- PostGIS types/functions live in the extensions schema on this backend.
SET search_path = public, extensions
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_dest geography;
  v_trip_id UUID;
  v_pin TEXT;
  v_vehicle_id UUID;
  v_offer public.departure_room_messages;
  v_driver_id TEXT;
  v_seats INT;
  v_price NUMERIC;
  v_rider RECORD;
  v_rider_count INT := 0;
BEGIN
  PERFORM public.require_verified_student(v_up);

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can start the trip';
  END IF;
  IF v_room.meetup_point_id IS NULL THEN
    RAISE EXCEPTION 'Room has no meetup point';
  END IF;

  -- Same fixed corridor coordinates as /commute/new.
  v_dest := CASE v_room.destination_label
    WHEN 'مدينة نصر' THEN ST_SetSRID(ST_MakePoint(31.326, 30.0566), 4326)::geography
    WHEN 'الكوربة ومصر الجديدة' THEN ST_SetSRID(ST_MakePoint(31.3256, 30.0919), 4326)::geography
    WHEN 'التجمع الخامس' THEN ST_SetSRID(ST_MakePoint(31.4289, 30.0074), 4326)::geography
    WHEN 'المعادي' THEN ST_SetSRID(ST_MakePoint(31.2769, 29.9602), 4326)::geography
    WHEN 'الدقي والزمالك' THEN ST_SetSRID(ST_MakePoint(31.2119, 30.0383), 4326)::geography
    WHEN 'الرحاب ومدينتي' THEN ST_SetSRID(ST_MakePoint(31.4873, 30.0561), 4326)::geography
    WHEN 'العبور' THEN ST_SetSRID(ST_MakePoint(31.4733, 30.2290), 4326)::geography
    ELSE NULL
  END;
  IF v_dest IS NULL THEN
    RAISE EXCEPTION 'Unknown destination zone';
  END IF;

  v_pin := lpad(floor(random() * 10000)::text, 4, '0');

  IF p_offer_message_id IS NOT NULL THEN
    -- Driver-carpool conversion: creator is the offering driver.
    SELECT * INTO v_offer FROM public.departure_room_messages msg
    WHERE msg.id = p_offer_message_id AND msg.room_id = p_room_id AND msg.kind = 'driver_offer';
    IF v_offer.id IS NULL THEN
      RAISE EXCEPTION 'Offer not found in this room';
    END IF;
    v_driver_id := v_offer.sender_id;
    v_seats := v_offer.offer_seats;
    v_price := v_offer.offer_price_egp;

    SELECT v.id INTO v_vehicle_id FROM public.vehicles v
    WHERE v.driver_id = v_driver_id ORDER BY v.created_at ASC LIMIT 1;

    INSERT INTO public.trips (
      campus_id, creator_id, trip_mode, vehicle_id, meetup_point_id,
      destination_label, destination_point,
      departure_window_start, departure_window_end, max_wait_minutes,
      total_seats, seats_available, price_per_seat_egp, status, boarding_pin
    ) VALUES (
      v_room.campus_id, v_driver_id, 'driver_carpool', v_vehicle_id, v_room.meetup_point_id,
      v_room.destination_label, v_dest,
      now(), now() + interval '30 minutes', 15,
      v_seats, v_seats, v_price, 'locked', v_pin
    ) RETURNING id INTO v_trip_id;

    INSERT INTO public.trip_participants (trip_id, user_id, role, seats_reserved, status)
    VALUES (v_trip_id, v_driver_id, 'driver', 1, 'confirmed');

    FOR v_rider IN
      SELECT m.user_id FROM public.departure_room_members m
      WHERE m.room_id = p_room_id AND m.user_id <> v_driver_id
      ORDER BY m.joined_at ASC
    LOOP
      EXIT WHEN v_rider_count >= v_seats;
      INSERT INTO public.trip_participants (trip_id, user_id, role, seats_reserved, status)
      VALUES (v_trip_id, v_rider.user_id, 'rider', 1, 'confirmed');
      v_rider_count := v_rider_count + 1;
    END LOOP;

    UPDATE public.trips
    SET seats_available = GREATEST(v_seats - v_rider_count, 0)
    WHERE id = v_trip_id;
  ELSE
    -- Rider-split conversion: creator is the room admin (split host).
    INSERT INTO public.trips (
      campus_id, creator_id, trip_mode, meetup_point_id,
      destination_label, destination_point,
      departure_window_start, departure_window_end, max_wait_minutes,
      total_seats, seats_available, status, boarding_pin
    ) VALUES (
      v_room.campus_id, v_up.user_id, 'rider_split', v_room.meetup_point_id,
      v_room.destination_label, v_dest,
      now(), now() + interval '30 minutes', 15,
      (SELECT count(*) FROM public.departure_room_members WHERE room_id = p_room_id),
      0, 'locked', v_pin
    ) RETURNING id INTO v_trip_id;

    FOR v_rider IN
      SELECT m.user_id, m.role FROM public.departure_room_members m
      WHERE m.room_id = p_room_id ORDER BY m.joined_at ASC
    LOOP
      INSERT INTO public.trip_participants (trip_id, user_id, role, seats_reserved, status)
      VALUES (
        v_trip_id, v_rider.user_id,
        CASE WHEN v_rider.user_id = v_up.user_id THEN 'split_host' ELSE 'rider' END,
        1, 'confirmed'
      );
    END LOOP;
  END IF;

  UPDATE public.departure_rooms
  SET status = 'departed', converted_trip_id = v_trip_id
  WHERE id = p_room_id;

  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (p_room_id, v_up.user_id, 'system', 'اتجمعنا وهنتحرك — الغرفة اتحولت لمشوار');

  RETURN v_trip_id;
END;
$$;
