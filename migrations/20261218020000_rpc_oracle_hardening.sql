-- RPC oracles + photo enumeration hardening (issue #949, Agent 2).
--
-- Verified on origin/main before writing this (all four claims true):
-- 1. public.check_trip_participant(trip, user, statuses) was SECURITY
--    DEFINER, granted to anon, with a free p_user_id: any visitor could
--    probe anyone's participation/status in any trip. Every internal
--    caller is an RLS policy passing current_auth_user_id(), so the
--    function now answers only about the caller themself (plus
--    service_role / direct-SQL contexts with no JWT claims, the same
--    trusted-context pattern as check_and_log_creation). Grants stay:
--    RLS policy evaluation runs as the querying role, so revoking
--    EXECUTE would break trip_participants/trip_messages/settlements/
--    trip_live_positions policies. Probing someone else now returns
--    plain false, indistinguishable from "not a participant".
-- 2. public.has_active_driver_subscription(user) was granted to
--    authenticated with no caller check; the client never calls it.
--    Internal cross-user callers exist (room-convert checks the
--    driver's subscription while the caller is another member), so
--    the real check moves to private.has_active_driver_subscription
--    (PostgREST does not expose the private schema; convert is
--    redefined below verbatim except that one call). The public name
--    becomes a caller/admin-only wrapper. guard_trip_write and
--    post_driver_offer keep calling the public wrapper: both only
--    ever pass the caller's own id (guard's subscription branch runs
--    only for non-admin authenticated inserts, creator pinned to the
--    caller by RLS; admin/service bypass above it).
-- 3. public.trips_with_blocked_participant(ids) accepted an unbounded
--    array from any authenticated user (even unverified/suspended)
--    for trips of any status, leaking block relationships and
--    driver/car verification. Now: verified + unrestricted caller
--    only (else empty), first 20 ids only (the /home batch size),
--    and only matching, seats-available, window-open trips whose
--    gender policy admits the caller — exactly the trips /home could
--    show them. The dead-driver/block logic is verbatim.
-- 4. Storage: any verified student could read (and list) every
--    avatars/* object. Supabase Storage has no list-vs-read policy
--    split — listing and signed-URL reads both run the SELECT
--    policy — so the policy itself now requires entitlement:
--    owner, admin, or private.can_read_avatar(name), which mirrors
--    get_trip_members: a verified, unrestricted caller who shares a
--    trip with the photo's owner, or who could pre-join a visible
--    matching trip the owner participates in, and only for the
--    owner's CURRENT avatar_key (stale/orphaned photos become
--    unreadable). Listing the bucket now returns only photos the
--    caller is entitled to see. Limit, honestly: a member who once
--    saw a photo can keep a copy; no policy can undo that. Signed
--    URLs still expire in 300s.
-- 5. Same class found while auditing: recent_trip_message_count /
--    recent_room_message_count / recent_safety_report_count were
--    granted to authenticated with a free sender id (anyone could
--    probe anyone's recent message/report counts). Their only
--    callers are invoker guard triggers where sender/reporter is
--    pinned to the caller by RLS (service/admin bypass before the
--    count), so they now return 0 for anyone but the caller.
--
-- Live before/after probes for the leader applying this (rollback or
-- throwaway accounts; never run against real users' data):
--   anon:    rpc check_trip_participant(real trip, real user) -> false
--   stranger: rpc has_active_driver_subscription(driver) -> false;
--             rpc trips_with_blocked_participant([finished trip]) -> []
--             storage list avatars/ -> only entitled photos
--   member:  lobby/home avatars, sonar, subscription publish and
--             room-convert still work exactly as before.

-- ---------- private schema (not exposed by PostgREST) --------------
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC;
GRANT USAGE ON SCHEMA private TO anon, authenticated, service_role;

-- ---------- 1. check_trip_participant: caller-only ------------------
CREATE OR REPLACE FUNCTION public.check_trip_participant(
  p_trip_id UUID,
  p_user_id TEXT,
  p_statuses TEXT[] DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    p_user_id = public.current_auth_user_id()
    OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
    OR (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
         = 'service_role',
    false
  ) AND EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = p_user_id
      AND (p_statuses IS NULL OR status = ANY(p_statuses))
  );
$$;

REVOKE ALL ON FUNCTION public.check_trip_participant(UUID, TEXT, TEXT[])
  FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_trip_participant(UUID, TEXT, TEXT[])
  TO anon, authenticated, service_role;

-- ---------- 2. has_active_driver_subscription: private twin + gate --
CREATE OR REPLACE FUNCTION private.has_active_driver_subscription(p_user_id TEXT)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.driver_subscriptions
    WHERE user_id = p_user_id
      AND status = 'active'
      AND (starts_at IS NULL OR starts_at <= now())
      AND (expires_at IS NULL OR expires_at > now())
  );
$$;

REVOKE ALL ON FUNCTION private.has_active_driver_subscription(TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.has_active_driver_subscription(TEXT)
  TO service_role;

CREATE OR REPLACE FUNCTION public.has_active_driver_subscription(p_user_id TEXT)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    p_user_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
    OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
    OR (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
         = 'service_role',
    false
  ) AND private.has_active_driver_subscription(p_user_id);
$$;

REVOKE ALL ON FUNCTION public.has_active_driver_subscription(TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_driver_subscription(TEXT)
  TO authenticated, service_role;

-- ---------- 3. trips_with_blocked_participant: verified/capped/visible
CREATE OR REPLACE FUNCTION public.trips_with_blocked_participant(p_trip_ids UUID[])
RETURNS TABLE (trip_id UUID)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT DISTINCT t.id
  FROM public.trips t
  JOIN public.user_profiles caller
    ON caller.user_id = public.current_auth_user_id()
   AND caller.student_status = 'verified'
   AND (caller.restricted_until IS NULL OR caller.restricted_until <= now())
  WHERE t.id = ANY (p_trip_ids[1:20])
    AND t.status = 'matching'
    AND t.seats_available > 0
    AND t.departure_window_end > now()
    AND (
      t.gender_policy = 'any'
      OR (t.gender_policy = 'female_only' AND caller.gender = 'female')
      OR (t.gender_policy = 'male_only' AND caller.gender = 'male')
    )
    AND (
      -- Dead driver trip for everyone except its creator (home list
      -- hides these like blocked-participant trips; see above).
      (t.trip_mode = 'driver_carpool'
       AND t.creator_id <> public.current_auth_user_id()
       AND NOT EXISTS (SELECT 1 FROM public.user_profiles up
                       WHERE up.user_id = t.creator_id
                         AND up.driver_status = 'verified')
       )
      OR (t.trip_mode = 'driver_carpool'
       AND t.creator_id <> public.current_auth_user_id()
       AND NOT EXISTS (SELECT 1 FROM public.vehicles v
                       WHERE v.id = t.vehicle_id
                         AND v.verification_status = 'verified'))
      OR
      public.users_have_block(public.current_auth_user_id(), t.creator_id)
      OR EXISTS (
        SELECT 1
        FROM public.trip_participants tp
        JOIN public.user_blocks b
          ON (b.blocker_id = public.current_auth_user_id() AND b.blocked_id = tp.user_id)
          OR (b.blocker_id = tp.user_id AND b.blocked_id = public.current_auth_user_id())
        WHERE tp.trip_id = t.id
          AND tp.user_id <> public.current_auth_user_id()
          AND tp.status NOT IN ('cancelled', 'completed', 'no_show')
      )
    );
$$;

REVOKE ALL ON FUNCTION public.trips_with_blocked_participant(UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.trips_with_blocked_participant(UUID[]) TO authenticated;

-- ---------- 4. Avatars: entitled readers only, no enumeration -------
CREATE OR REPLACE FUNCTION private.can_read_avatar(p_object_name TEXT)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH caller AS (
    SELECT up.user_id, up.gender
    FROM public.user_profiles up
    WHERE up.user_id = public.current_auth_user_id()
      AND up.student_status = 'verified'
      AND (up.restricted_until IS NULL OR up.restricted_until <= now())
  ), owner AS (
    SELECT up.user_id
    FROM public.user_profiles up
    WHERE up.avatar_key = p_object_name
      AND (storage.foldername(p_object_name))[1] = 'avatars'
      AND (storage.foldername(p_object_name))[2] = up.user_id
  )
  SELECT EXISTS (SELECT 1 FROM caller)
     AND EXISTS (SELECT 1 FROM owner)
     AND EXISTS (
       SELECT 1
       FROM public.trips t
       JOIN public.trip_participants op
         ON op.trip_id = t.id
        AND op.user_id = (SELECT user_id FROM owner)
        AND op.status <> 'cancelled'
       WHERE
         -- Already sharing a trip with the owner (lobby/summary),
         -- whatever the trip status.
         (
           t.creator_id = (SELECT user_id FROM caller)
           OR EXISTS (
             SELECT 1 FROM public.trip_participants cp
             WHERE cp.trip_id = t.id
               AND cp.user_id = (SELECT user_id FROM caller)
               AND cp.status <> 'cancelled'
           )
         )
         -- Or pre-join: a visible matching trip the caller could
         -- join, mirroring get_trip_members exactly (gender policy
         -- admits caller, no block with creator or any participant).
         OR (
           t.status = 'matching'
           AND t.seats_available > 0
           AND t.departure_window_end > now()
           AND (
             t.gender_policy = 'any'
             OR (t.gender_policy = 'female_only'
                 AND (SELECT gender FROM caller) = 'female')
             OR (t.gender_policy = 'male_only'
                 AND (SELECT gender FROM caller) = 'male')
           )
           AND NOT EXISTS (
             SELECT 1 FROM public.user_blocks b
             WHERE (b.blocker_id = (SELECT user_id FROM caller)
                    AND (b.blocked_id = t.creator_id
                         OR b.blocked_id IN (
                              SELECT user_id FROM public.trip_participants
                              WHERE trip_id = t.id AND status <> 'cancelled')))
                OR (b.blocked_id = (SELECT user_id FROM caller)
                    AND (b.blocker_id = t.creator_id
                         OR b.blocker_id IN (
                              SELECT user_id FROM public.trip_participants
                              WHERE trip_id = t.id AND status <> 'cancelled')))
           )
         )
     );
$$;

REVOKE ALL ON FUNCTION private.can_read_avatar(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_read_avatar(TEXT)
  TO authenticated, service_role;

DROP POLICY IF EXISTS fareshare_uploads_select ON storage.objects;
CREATE POLICY fareshare_uploads_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (
    (storage.foldername(name))[2] = auth.uid()::text
    OR public.caller_is_admin()
    OR private.can_read_avatar(name)
  )
);

-- ---------- 5. Same class: recent_*_count caller-only ---------------
CREATE OR REPLACE FUNCTION public.recent_trip_message_count(p_sender_id TEXT)
RETURNS INT LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT CASE
    WHEN p_sender_id = public.current_auth_user_id()
      OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
      OR (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
           = 'service_role'
    THEN (
      SELECT count(*)::INT
      FROM (
        SELECT 1
        FROM public.trip_messages
        WHERE sender_id = p_sender_id
          AND created_at > now() - interval '60 seconds'
        LIMIT 20
      ) AS recent_messages
    )
    ELSE 0
  END;
$$;

REVOKE ALL ON FUNCTION public.recent_trip_message_count(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_trip_message_count(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.recent_room_message_count(p_sender_id TEXT)
RETURNS INT LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT CASE
    WHEN p_sender_id = public.current_auth_user_id()
      OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
      OR (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
           = 'service_role'
    THEN (
      SELECT count(*)::INT
      FROM (
        SELECT 1
        FROM public.departure_room_messages
        WHERE sender_id = p_sender_id
          AND created_at > now() - interval '60 seconds'
        LIMIT 20
      ) AS recent_messages
    )
    ELSE 0
  END;
$$;

REVOKE ALL ON FUNCTION public.recent_room_message_count(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_room_message_count(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.recent_safety_report_count(p_reporter_id TEXT)
RETURNS INT LANGUAGE sql SECURITY DEFINER SET search_path = public STABLE AS $$
  SELECT CASE
    WHEN p_reporter_id = public.current_auth_user_id()
      OR nullif(current_setting('request.jwt.claims', true), '') IS NULL
      OR (current_setting('request.jwt.claims', true)::jsonb ->> 'role')
           = 'service_role'
    THEN (
      SELECT count(*)::INT
      FROM (
        SELECT 1
        FROM public.safety_reports
        WHERE reporter_id = p_reporter_id
          AND created_at > now() - interval '24 hours'
        LIMIT 5
      ) AS recent_reports
    )
    ELSE 0
  END;
$$;

REVOKE ALL ON FUNCTION public.recent_safety_report_count(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recent_safety_report_count(TEXT) TO authenticated;

-- ---------- 2b. convert_room_to_trip: private subscription check ----
-- Verbatim from 20261217090000_driver_trip_price_required.sql except
-- has_active_driver_subscription now resolves to the private twin:
-- the converting caller is a room member, not the driver, so the
-- public caller-gated wrapper would wrongly refuse every convert.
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
    IF NOT private.has_active_driver_subscription(v_driver_id) THEN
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

REVOKE ALL ON FUNCTION public.convert_room_to_trip(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_room_to_trip(UUID, UUID) TO authenticated;
