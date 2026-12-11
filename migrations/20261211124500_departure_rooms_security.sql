-- Departure-rooms security + race fixes (2026-12-11, credit-burn wave 2B).
-- Coordinator applies; validated BEGIN...ROLLBACK against prod first.
--
-- Audit findings closed here:
-- 1. Pending-vehicle offers: post_driver_offer checked driver_status only
--    and convert_room_to_trip picked ANY vehicle (pending/rejected/NULL),
--    bypassing guard_trip_write's verified-vehicle rule because convert is
--    SECURITY DEFINER (current_user=postgres). Both paths now require a
--    verification_status='verified' car and seats <= its passenger cap,
--    re-checked at convert time (car may be edited back to pending after
--    the offer).
-- 2. Block bypass: rooms never consulted user_blocks, so convert could
--    force a blocked pair into one trip (reserve_trip_seat only checked
--    the trip creator). Join/offer check the caller against every room
--    member; convert checks every pair among the FINAL participants and
--    fails atomically (admin kicks / member leaves, then retry) instead
--    of silently excluding someone. Reserve now checks all active
--    participants, not just the creator.
-- 3. One-room / intent races: join_or_create_room checked "already in a
--    room" BEFORE its per-user advisory lock and never re-checked, so two
--    parallel joins to different zones both passed. post_driver_offer
--    took no user lock at all. reserve_trip_seat read the intent without
--    FOR UPDATE, so one searching intent could be spent on two trips in
--    parallel. Convert forced members into a trip even if already active
--    in another trip and left their searching intents searching.
--    Lock contract (single per-user key hashtext(user_id) everywhere):
--      join   U(self) -> zone -> room
--      offer  U(self) -> room
--      convert snapshot members, U(all, sorted) -> room, re-verify set
--      reserve U(self) -> trip -> intent
--      leave_trip U(self) -> trip ; leave_room U(self) -> room
--      kick   U(target) -> room
--    guard_one_active_trip moves to the same U key (was a prefixed key,
--    which could deadlock against convert: U -> one_active vs
--    one_active -> U). A participant-activation trigger takes U(user) so
--    direct creator-participant inserts serialize against convert's
--    active-trip check; it does NOT ban multi-trip participation
--    (voluntary reserve stays as-is; only forced convert enrollment is
--    checked).
-- 4. Driverless carpool: leave_trip transferred a driver_carpool to the
--    earliest rider as split_host, keeping vehicle_id/price with no
--    driver. The driver leaving a carpool now cancels the trip and all
--    active participants ('cancelled_driver_left'); split transfer is
--    unchanged.
-- Also: restricted_until now gates room entry/offer/convert/list/chat
-- (leave_room/leave_trip stay ungated so nobody is trapped), rooms
-- SELECT no longer exposes departed/cancelled rooms to every verified
-- student, and convert re-checks every final participant is verified,
-- unrestricted and same-campus.

-- ---------- helpers -------------------------------------------------------
CREATE OR REPLACE FUNCTION public.require_verified_student(p_up public.user_profiles)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  IF p_up IS NULL OR p_up.student_status <> 'verified'
     OR (p_up.restricted_until IS NOT NULL AND p_up.restricted_until > now()) THEN
    RAISE EXCEPTION 'Only verified students can use departure rooms';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.users_have_block(p_a TEXT, p_b TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = p_a AND b.blocked_id = p_b)
       OR (b.blocker_id = p_b AND b.blocked_id = p_a)
  );
$$;

-- Caller vs every current member of a room (join/offer entry check).
CREATE OR REPLACE FUNCTION public.assert_no_block_with_room(p_user_id TEXT, p_room_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.departure_room_members m
    JOIN public.user_blocks b
      ON (b.blocker_id = p_user_id AND b.blocked_id = m.user_id)
      OR (b.blocker_id = m.user_id AND b.blocked_id = p_user_id)
    WHERE m.room_id = p_room_id AND m.user_id <> p_user_id
  ) THEN
    RAISE EXCEPTION 'blocked_member_in_room';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.users_have_block(TEXT, TEXT),
  public.assert_no_block_with_room(TEXT, UUID),
  public.require_verified_student(public.user_profiles)
  FROM PUBLIC, anon, authenticated;

-- ---------- join_or_create_room: user lock FIRST, then re-check ----------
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

  -- Serialize per-user BEFORE the one-room check: previously the check ran
  -- unlocked and was never repeated, so parallel joins to two zones both
  -- saw "no room" and both joined/created.
  PERFORM pg_advisory_xact_lock(hashtext(v_up.user_id));

  -- One active room per user: if already in an open room, return THAT room.
  SELECT r.* INTO v_room
  FROM public.departure_rooms r
  JOIN public.departure_room_members m ON m.room_id = r.id
  WHERE m.user_id = v_up.user_id AND r.status = 'open' AND r.expires_at > now()
  ORDER BY r.created_at ASC LIMIT 1;

  IF v_room.id IS NOT NULL THEN
    SELECT * INTO v_member FROM public.departure_room_members m
    WHERE m.room_id = v_room.id AND m.user_id = v_up.user_id;
    RETURN QUERY SELECT v_room.id, false, v_member.role;
    RETURN;
  END IF;

  -- Per-zone lock: two different users creating for the same zone.
  PERFORM pg_advisory_xact_lock(hashtext(v_up.campus_id::text || ':' || p_destination_label));

  -- Lazy expiry, scoped to this zone (see 20261211084000).
  UPDATE public.departure_rooms
  SET status = 'expired'
  WHERE campus_id = v_up.campus_id
    AND destination_label = p_destination_label
    AND status = 'open'
    AND expires_at <= now();

  v_room := public.open_room_for_zone(v_up.campus_id, p_destination_label);

  IF v_room.id IS NOT NULL THEN
    SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = v_room.id FOR UPDATE;
    IF v_room.status <> 'open' OR v_room.expires_at <= now() THEN
      RAISE EXCEPTION 'Room is not open';
    END IF;
    PERFORM public.assert_no_block_with_room(v_up.user_id, v_room.id);
    IF (SELECT count(*) FROM public.departure_room_members m WHERE m.room_id = v_room.id) >= 6 THEN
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

-- ---------- leave_room: never gated by verified/restricted ---------------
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
  IF v_up IS NULL THEN
    RAISE EXCEPTION 'Not a room member';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(v_up.user_id));

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id FOR UPDATE;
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
    SELECT * INTO v_next FROM public.departure_room_members m
    WHERE m.room_id = p_room_id ORDER BY m.joined_at ASC, m.user_id ASC LIMIT 1;
    UPDATE public.departure_rooms SET admin_user_id = v_next.user_id WHERE id = p_room_id;
    UPDATE public.departure_room_members SET role = 'admin'
    WHERE room_id = p_room_id AND user_id = v_next.user_id;
    INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
    VALUES (p_room_id, v_next.user_id, 'system', 'انتقلت إدارة الغرفة لأقدم عضو');
  END IF;
END;
$$;

-- ---------- kick_member: U(target) -> room --------------------------------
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
  IF p_user_id = v_up.user_id THEN
    RAISE EXCEPTION 'Admin cannot kick themselves — leave the room instead';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_user_id));

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can remove members';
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

-- ---------- set_room_meetup: lock the room row ----------------------------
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

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF v_room.id IS NULL OR v_room.status <> 'open' THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.admin_user_id <> v_up.user_id THEN
    RAISE EXCEPTION 'Only the room admin can change the meetup spot';
  END IF;

  SELECT * INTO v_spot FROM public.campus_meetup_points p
  WHERE p.id = p_meetup_point_id AND p.campus_id = v_room.campus_id AND p.is_active;
  IF v_spot.id IS NULL THEN
    RAISE EXCEPTION 'Unknown meetup point';
  END IF;

  UPDATE public.departure_rooms SET meetup_point_id = p_meetup_point_id WHERE id = p_room_id;

  INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
  VALUES (p_room_id, v_up.user_id, 'system', 'تم تغيير نقطة التجمع إلى ' || v_spot.name);
END;
$$;

-- ---------- post_driver_offer: verified car + blocks + user lock ----------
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

-- ---------- list_open_rooms: verified + unrestricted only -----------------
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
        AND up.student_status = 'verified'
        AND (up.restricted_until IS NULL OR up.restricted_until <= now())
    )
  GROUP BY r.destination_label, r.id, r.expires_at
  ORDER BY r.destination_label;
$$;

-- ---------- convert_room_to_trip: full final-set validation ---------------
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

-- ---------- reserve_trip_seat: user lock, participant blocks, intent lock
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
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
    SELECT gender INTO v_creator_gender FROM public.user_profiles WHERE user_id = v_trip.creator_id;
    IF v_intent.gender_policy = 'female_only' AND v_creator_gender IS DISTINCT FROM 'female' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
    IF v_intent.gender_policy = 'male_only' AND v_creator_gender IS DISTINCT FROM 'male' THEN
      RAISE EXCEPTION 'Intent is restricted by gender policy';
    END IF;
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

-- ---------- leave_trip: driver leaving a carpool cancels it ---------------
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
    UPDATE public.trip_participants
    SET status = 'cancelled', cancelled_at = now()
    WHERE trip_id = p_trip_id
      AND status NOT IN ('cancelled', 'completed', 'no_show');
    UPDATE public.trips SET status = 'cancelled', updated_at = now()
    WHERE id = p_trip_id;
    INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
    VALUES (p_trip_id, v_uid, 'system',
      COALESCE(v_name, 'السائق') || ' خرج من الجروب، والمشوار اتلغى عشان مفيش عربية');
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

-- ---------- one-active-trip guard: same per-user lock key -----------------
CREATE OR REPLACE FUNCTION public.guard_one_active_trip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.creator_id));

  IF EXISTS (
    SELECT 1
    FROM public.trips t
    WHERE t.creator_id = NEW.creator_id
      AND t.status IN ('matching', 'locked', 'boarding', 'in_progress')
  ) THEN
    RAISE EXCEPTION 'You already have an active trip';
  END IF;

  RETURN NEW;
END;
$$;

-- Participant activation takes the user lock so direct group creation
-- (trip + creator participant inserts) serializes against convert's
-- already-active check. Lock only; no new product restriction.
CREATE OR REPLACE FUNCTION public.lock_participant_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(NEW.user_id));
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_participants_lock_user ON public.trip_participants;
CREATE TRIGGER trip_participants_lock_user
  BEFORE INSERT OR UPDATE OF status, user_id, trip_id ON public.trip_participants
  FOR EACH ROW
  WHEN (NEW.status NOT IN ('cancelled', 'completed', 'no_show'))
  EXECUTE FUNCTION public.lock_participant_user();
REVOKE ALL ON FUNCTION public.lock_participant_user(),
  public.guard_one_active_trip()
  FROM PUBLIC, anon, authenticated;

-- ---------- RLS: rooms discovery + chat ------------------------------------
DROP POLICY IF EXISTS "Verified students read departure rooms" ON public.departure_rooms;
CREATE POLICY "Verified students read departure rooms"
  ON public.departure_rooms FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.user_id = public.current_auth_user_id()
        AND up.student_status = 'verified'
        AND (up.restricted_until IS NULL OR up.restricted_until <= now())
    )
    AND (
      (status = 'open' AND expires_at > now())
      OR public.is_departure_room_member(id)
    )
  );

DROP POLICY IF EXISTS "Room members post chat messages" ON public.departure_room_messages;
CREATE POLICY "Room members post chat messages"
  ON public.departure_room_messages FOR INSERT
  WITH CHECK (
    public.is_departure_room_member(room_id)
    AND sender_id = public.current_auth_user_id()
    AND kind = 'user'
    AND EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.user_id = public.current_auth_user_id()
        AND up.student_status = 'verified'
        AND (up.restricted_until IS NULL OR up.restricted_until <= now())
    )
    AND EXISTS (
      SELECT 1 FROM public.departure_rooms r
      WHERE r.id = room_id AND r.status = 'open' AND r.expires_at > now()
    )
  );

-- ---------- grants ----------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.join_or_create_room(TEXT), public.leave_room(UUID),
  public.set_room_meetup(UUID, UUID), public.kick_member(UUID, TEXT),
  public.post_driver_offer(UUID, INT, NUMERIC), public.list_open_rooms(),
  public.convert_room_to_trip(UUID, UUID),
  public.reserve_trip_seat(UUID, INT, UUID, TEXT), public.leave_trip(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.join_or_create_room(TEXT), public.leave_room(UUID),
  public.set_room_meetup(UUID, UUID), public.kick_member(UUID, TEXT),
  public.post_driver_offer(UUID, INT, NUMERIC), public.list_open_rooms(),
  public.convert_room_to_trip(UUID, UUID),
  public.reserve_trip_seat(UUID, INT, UUID, TEXT), public.leave_trip(UUID)
  TO authenticated;
