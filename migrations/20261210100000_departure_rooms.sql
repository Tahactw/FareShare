-- 2026-12-10 ~08:40 EET — Remy — FEATURE: Departure Rooms («غرف المروّحين»)
-- Approved by Taha 2026-12-10 08:11 with Remy's amendments: (1) meetup spots come
-- ONLY from campus_meetup_points (no free text); (2) on «اتجمعنا وهنتحرك» the room
-- converts into the EXISTING trip/lobby flow (a normal trips row + participants,
-- room.links via converted_trip_id); (3) an accepted driver offer creates a
-- driver_carpool trip. One open room per zone, one active room per user,
-- 45-minute TTL (lazy expiry: queries treat expires_at <= now() as closed).
-- Corridor coordinates are the same 6 fixed labels/coords as /commute/new.

CREATE TABLE public.departure_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id UUID NOT NULL REFERENCES public.campuses(id),
  destination_label TEXT NOT NULL,
  meetup_point_id UUID REFERENCES public.campus_meetup_points(id),
  admin_user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id),
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'departed', 'expired', 'cancelled')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '45 minutes'),
  converted_trip_id UUID REFERENCES public.trips(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One open room per (campus, zone). Closed rooms keep their rows for history.
CREATE UNIQUE INDEX departure_rooms_one_open_per_zone
  ON public.departure_rooms (campus_id, destination_label) WHERE status = 'open';

CREATE TABLE public.departure_room_members (
  room_id UUID NOT NULL REFERENCES public.departure_rooms(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'member', 'driver')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id)
);

CREATE TABLE public.departure_room_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id UUID NOT NULL REFERENCES public.departure_rooms(id) ON DELETE CASCADE,
  sender_id TEXT REFERENCES public.user_profiles(user_id),
  kind TEXT NOT NULL DEFAULT 'user'
    CHECK (kind IN ('user', 'system', 'driver_offer')),
  body TEXT NOT NULL CHECK (char_length(body) <= 500),
  offer_seats INT,
  offer_price_egp NUMERIC(8, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---- membership helper (avoids RLS recursion in policies) ------------------
CREATE OR REPLACE FUNCTION public.is_departure_room_member(p_room_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.departure_room_members m
    WHERE m.room_id = p_room_id AND m.user_id = public.current_auth_user_id()
  );
$$;

-- ---- RLS -------------------------------------------------------------------
ALTER TABLE public.departure_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departure_room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departure_room_messages ENABLE ROW LEVEL SECURITY;

-- Verified students see open rooms (for the /home card + joining).
CREATE POLICY "Verified students read departure rooms"
  ON public.departure_rooms FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.user_id = public.current_auth_user_id() AND up.student_status = 'verified'
    )
  );

-- Members read the roster of their own room.
CREATE POLICY "Room members read departure room members"
  ON public.departure_room_members FOR SELECT
  USING (public.is_departure_room_member(room_id));

-- Members read the chat of their own room.
CREATE POLICY "Room members read departure room messages"
  ON public.departure_room_messages FOR SELECT
  USING (public.is_departure_room_member(room_id));

-- Members post plain chat messages as themselves (system/offer rows come
-- from RPCs only; the kind check enforces that).
CREATE POLICY "Room members post chat messages"
  ON public.departure_room_messages FOR INSERT
  WITH CHECK (
    public.is_departure_room_member(room_id)
    AND sender_id = public.current_auth_user_id()
    AND kind = 'user'
  );

-- No direct UPDATE/DELETE policies: all mutations go through the RPCs below.

-- ---- shared guards ----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.departure_room_caller()
RETURNS public.user_profiles
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT up FROM public.user_profiles up
  WHERE up.user_id = public.current_auth_user_id();
$$;

CREATE OR REPLACE FUNCTION public.require_verified_student(p_up public.user_profiles)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_up IS NULL OR p_up.student_status <> 'verified' THEN
    RAISE EXCEPTION 'Only verified students can use departure rooms';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.open_room_for_zone(p_campus_id UUID, p_label TEXT)
RETURNS public.departure_rooms
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT r FROM public.departure_rooms r
  WHERE r.campus_id = p_campus_id
    AND r.destination_label = p_label
    AND r.status = 'open'
    AND r.expires_at > now()
  ORDER BY r.created_at ASC
  LIMIT 1;
$$;

-- ---- RPC: join the zone's open room, or create it (caller becomes admin) ---
CREATE OR REPLACE FUNCTION public.join_or_create_room(p_destination_label TEXT)
RETURNS TABLE (room_id UUID, is_new BOOLEAN, your_role TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_member public.departure_room_members;
  v_spot UUID;
  v_name TEXT;
BEGIN
  PERFORM public.require_verified_student(v_up);

  -- One active room per user: if already in an open room, return THAT room.
  SELECT r INTO v_room
  FROM public.departure_rooms r
  JOIN public.departure_room_members m ON m.room_id = r.id
  WHERE m.user_id = v_up.user_id AND r.status = 'open' AND r.expires_at > now()
  ORDER BY r.created_at ASC LIMIT 1;

  IF v_room.id IS NOT NULL THEN
    SELECT m INTO v_member FROM public.departure_room_members m
    WHERE m.room_id = v_room.id AND m.user_id = v_up.user_id;
    RETURN QUERY SELECT v_room.id, false, v_member.role;
    RETURN;
  END IF;

  -- Serialize per-user so two parallel joins can't double-create/join.
  PERFORM pg_advisory_xact_lock(hashtext(v_up.user_id));

  v_room := public.open_room_for_zone(v_up.campus_id, p_destination_label);

  IF v_room.id IS NOT NULL THEN
    IF (SELECT count(*) FROM public.departure_room_members WHERE room_id = v_room.id) >= 6 THEN
      RAISE EXCEPTION 'Room is full';
    END IF;
    INSERT INTO public.departure_room_members (room_id, user_id, role)
    VALUES (v_room.id, v_up.user_id, 'member');
    v_name := coalesce(split_part(v_up.full_name, ' ', 1), 'طالب');
    INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
    VALUES (v_room.id, v_up.user_id, 'system', v_name || ' انضم للغرفة');
    RETURN QUERY SELECT v_room.id, false, 'member'::text;
    RETURN;
  END IF;

  -- No open room: create one; caller is Room Admin.
  SELECT id INTO v_spot FROM public.campus_meetup_points
  WHERE campus_id = v_up.campus_id AND is_active ORDER BY name ASC LIMIT 1;

  INSERT INTO public.departure_rooms (campus_id, destination_label, meetup_point_id, admin_user_id)
  VALUES (v_up.campus_id, p_destination_label, v_spot, v_up.user_id)
  RETURNING * INTO v_room;

  INSERT INTO public.departure_room_members (room_id, user_id, role)
  VALUES (v_room.id, v_up.user_id, 'admin');

  v_name := coalesce(split_part(v_up.full_name, ' ', 1), 'طالب');
  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (v_room.id, v_up.user_id, 'system', 'اتفتحت الغرفة — ' || v_name || ' هو مؤسس الغرفة');

  RETURN QUERY SELECT v_room.id, true, 'admin'::text;
END;
$$;

-- ---- RPC: leave a room (admin succession to oldest member) ------------------
CREATE OR REPLACE FUNCTION public.leave_room(p_room_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_next public.departure_room_members;
  v_name TEXT;
BEGIN
  PERFORM public.require_verified_student(v_up);

  SELECT r INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;

  DELETE FROM public.departure_room_members
  WHERE room_id = p_room_id AND user_id = v_up.user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not a room member';
  END IF;

  v_name := coalesce(split_part(v_up.full_name, ' ', 1), 'طالب');

  IF (SELECT count(*) FROM public.departure_room_members WHERE room_id = p_room_id) = 0 THEN
    UPDATE public.departure_rooms SET status = 'cancelled' WHERE id = p_room_id;
    RETURN;
  END IF;

  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (p_room_id, v_up.user_id, 'system', v_name || ' غادر الغرفة');

  IF v_room.admin_user_id = v_up.user_id THEN
    SELECT m INTO v_next FROM public.departure_room_members m
    WHERE m.room_id = p_room_id ORDER BY m.joined_at ASC LIMIT 1;
    UPDATE public.departure_rooms SET admin_user_id = v_next.user_id WHERE id = p_room_id;
    UPDATE public.departure_room_members SET role = 'admin'
    WHERE room_id = p_room_id AND user_id = v_next.user_id;
    INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
    VALUES (p_room_id, v_next.user_id, 'system', 'انتقلت إدارة الغرفة لأقدم عضو');
  END IF;
END;
$$;

-- ---- RPC: admin picks the on-campus meetup point ----------------------------
CREATE OR REPLACE FUNCTION public.set_room_meetup(p_room_id UUID, p_meetup_point_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_spot public.campus_meetup_points;
BEGIN
  PERFORM public.require_verified_student(v_up);

  SELECT r INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can change the meetup spot';
  END IF;

  SELECT p INTO v_spot FROM public.campus_meetup_points p
  WHERE p.id = p_meetup_point_id AND p.campus_id = v_room.campus_id AND p.is_active;
  IF v_spot.id IS NULL THEN
    RAISE EXCEPTION 'Unknown meetup point';
  END IF;

  UPDATE public.departure_rooms SET meetup_point_id = p_meetup_point_id WHERE id = p_room_id;

  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (p_room_id, v_up.user_id, 'system', 'تم تغيير نقطة التجمع إلى ' || v_spot.name);
END;
$$;

-- ---- RPC: admin kicks a member ----------------------------------------------
CREATE OR REPLACE FUNCTION public.kick_member(p_room_id UUID, p_user_id TEXT)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
  v_name TEXT;
BEGIN
  PERFORM public.require_verified_student(v_up);

  SELECT r INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can remove members';
  END IF;
  IF p_user_id = v_up.user_id THEN
    RAISE EXCEPTION 'Admin cannot kick themselves — leave the room instead';
  END IF;

  DELETE FROM public.departure_room_members
  WHERE room_id = p_room_id AND user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not a room member';
  END IF;

  SELECT coalesce(split_part(up.full_name, ' ', 1), 'طالب') INTO v_name
  FROM public.user_profiles up WHERE up.user_id = p_user_id;

  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (p_room_id, v_up.user_id, 'system', 'تم استبعاد ' || v_name || ' من الغرفة');
END;
$$;

-- ---- RPC: verified driver posts a car offer inside the room -----------------
CREATE OR REPLACE FUNCTION public.post_driver_offer(p_room_id UUID, p_seats INT, p_price NUMERIC)
RETURNS public.departure_room_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_up public.user_profiles := public.departure_room_caller();
  v_room public.departure_rooms;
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
  IF p_price < 0 THEN
    RAISE EXCEPTION 'Price cannot be negative';
  END IF;

  SELECT r INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;

  INSERT INTO public.departure_room_members (room_id, user_id, role)
  VALUES (p_room_id, v_up.user_id, 'driver')
  ON CONFLICT (room_id, user_id) DO NOTHING;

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

-- ---- RPC: list open rooms for the caller's campus (for the /home card) ------
CREATE OR REPLACE FUNCTION public.list_open_rooms()
RETURNS TABLE (destination_label TEXT, room_id UUID, member_count BIGINT, expires_at TIMESTAMPTZ)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT r.destination_label, r.id, count(m.user_id), r.expires_at
  FROM public.departure_rooms r
  LEFT JOIN public.departure_room_members m ON m.room_id = r.id
  WHERE r.status = 'open'
    AND r.expires_at > now()
    AND r.campus_id = (
      SELECT up.campus_id FROM public.user_profiles up
      WHERE up.user_id = public.current_auth_user_id()
    )
  GROUP BY r.destination_label, r.id, r.expires_at
  ORDER BY r.destination_label;
$$;

-- ---- RPC: convert an open room into a real trip (existing lobby flow) -------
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

  SELECT r INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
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
    ELSE NULL
  END;
  IF v_dest IS NULL THEN
    RAISE EXCEPTION 'Unknown destination zone';
  END IF;

  v_pin := lpad(floor(random() * 10000)::text, 4, '0');

  IF p_offer_message_id IS NOT NULL THEN
    -- Driver-carpool conversion: creator is the offering driver.
    SELECT msg INTO v_offer FROM public.departure_room_messages msg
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

GRANT EXECUTE ON FUNCTION public.is_departure_room_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_or_create_room(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leave_room(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_room_meetup(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.kick_member(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_driver_offer(UUID, INT, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_open_rooms() TO authenticated;
GRANT EXECUTE ON FUNCTION public.convert_room_to_trip(UUID, UUID) TO authenticated;
