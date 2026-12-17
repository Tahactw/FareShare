-- Audit batch 2026-12-17 (Taha: site still has many errors; fresh
-- driver+student hunt, Gemini 3.1 Pro all TRUE, GO-WITH-EDITS):
-- 1 PIN parallel brute-force, 2 suspension lifted by doc approval,
-- 3 blocked sender push/inbox leak, 4 get_trip_members enumeration,
-- 5 destination/polyline forge. No copy/design change.

CREATE OR REPLACE FUNCTION public.board_trip_with_pin_status(p_trip_id UUID, p_pin TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_pin TEXT;
  v_locked TIMESTAMPTZ;
  v_trip_status TEXT;
  v_window_end TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'not_authenticated';
  END IF;

  IF p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN 'bad_format';
  END IF;

  -- Serialize attempts per (user,trip): parallel guesses otherwise all
  -- read locked_until unlocked and brute-force the 9000 PIN space
  -- before any increment commits (2026-12-17 audit, Gemini TRUE).
  PERFORM pg_advisory_xact_lock(hashtext(v_uid), hashtext(p_trip_id::text));

  IF NOT EXISTS (
    SELECT 1
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = v_uid
      AND status = 'arrived_meetup'
  ) THEN
    RETURN 'not_arrived';
  END IF;

  SELECT status, departure_window_end, boarding_pin
    INTO v_trip_status, v_window_end, v_pin
  FROM public.trips
  WHERE id = p_trip_id;

  IF NOT (
    v_trip_status IN ('boarding', 'in_progress')
    OR (
      v_trip_status IN ('matching', 'locked')
      AND v_window_end IS NOT NULL
      AND v_window_end > now()
    )
  ) THEN
    RETURN 'trip_closed';
  END IF;

  DELETE FROM public.boarding_pin_attempts
  WHERE updated_at < now() - interval '7 days';

  SELECT locked_until INTO v_locked
  FROM public.boarding_pin_attempts
  WHERE user_id = v_uid AND trip_id = p_trip_id;

  IF v_locked IS NOT NULL AND v_locked > now() THEN
    RETURN 'locked';
  END IF;

  IF v_pin IS NULL OR trim(v_pin) <> p_pin THEN
    INSERT INTO public.boarding_pin_attempts (user_id, trip_id, attempts)
    VALUES (v_uid, p_trip_id, 1)
    ON CONFLICT (user_id, trip_id) DO UPDATE SET
      attempts = CASE
        WHEN public.boarding_pin_attempts.locked_until IS NOT NULL
         AND public.boarding_pin_attempts.locked_until <= now()
        THEN 1
        ELSE public.boarding_pin_attempts.attempts + 1
      END,
      locked_until = CASE
        WHEN (
          CASE
            WHEN public.boarding_pin_attempts.locked_until IS NOT NULL
             AND public.boarding_pin_attempts.locked_until <= now()
            THEN 1
            ELSE public.boarding_pin_attempts.attempts + 1
          END
        ) >= 5
        THEN now() + interval '15 minutes'
        ELSE NULL
      END,
      updated_at = now();

    RETURN 'wrong_pin';
  END IF;

  UPDATE public.trip_participants
  SET status = 'boarded', boarded_at = now()
  WHERE trip_id = p_trip_id
    AND user_id = v_uid
    AND status = 'arrived_meetup';

  IF FOUND THEN
    DELETE FROM public.boarding_pin_attempts
    WHERE user_id = v_uid AND trip_id = p_trip_id;
    RETURN 'boarded';
  END IF;

  RETURN 'not_arrived';
END;
$$;

REVOKE ALL ON FUNCTION public.board_trip_with_pin_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.board_trip_with_pin_status(UUID, TEXT) TO authenticated;


CREATE OR REPLACE FUNCTION public.reconcile_verification_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  -- Only real decisions reconcile; pending/expired writes are inert.
  IF NEW.status NOT IN ('approved', 'rejected')
     OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'approved' THEN
    IF NEW.submission_type = 'student_id' THEN
      UPDATE public.user_profiles
      SET student_status = 'verified'
      WHERE user_id = NEW.user_id
        AND student_status IN ('unverified', 'pending_review', 'rejected'); -- never lift suspended
    ELSIF NEW.submission_type = 'vehicle_registration' THEN
      UPDATE public.vehicles
      SET verification_status = 'verified'
      WHERE driver_id = NEW.user_id
        AND verification_status <> 'verified';
    END IF;

    -- Both driver documents approved -> driver verified, whichever
    -- document was approved second.
    IF NEW.submission_type IN ('driver_license', 'vehicle_registration')
       AND EXISTS (
         SELECT 1 FROM public.verification_submissions
         WHERE user_id = NEW.user_id
           AND submission_type = 'driver_license'
           AND status = 'approved'
       )
       AND EXISTS (
         SELECT 1 FROM public.verification_submissions
         WHERE user_id = NEW.user_id
           AND submission_type = 'vehicle_registration'
           AND status = 'approved'
       ) THEN
      UPDATE public.user_profiles
      SET driver_status = 'verified'
      WHERE user_id = NEW.user_id
        AND driver_status IN ('none', 'pending_review', 'rejected'); -- never lift suspended
    END IF;
  ELSE -- rejected
    IF NEW.submission_type = 'student_id' THEN
      UPDATE public.user_profiles
      SET student_status = 'rejected'
      WHERE user_id = NEW.user_id
        AND student_status = 'pending_review';
    END IF;

    IF NEW.submission_type IN ('driver_license', 'vehicle_registration') THEN
      UPDATE public.user_profiles
      SET driver_status = 'rejected'
      WHERE user_id = NEW.user_id
        AND driver_status = 'pending_review';
    END IF;

    IF NEW.submission_type = 'vehicle_registration' THEN
      UPDATE public.vehicles
      SET verification_status = 'rejected'
      WHERE driver_id = NEW.user_id
        AND verification_status = 'pending';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.reconcile_verification_decision() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS verification_submissions_reconcile ON public.verification_submissions;
CREATE TRIGGER verification_submissions_reconcile
AFTER UPDATE OF status ON public.verification_submissions
FOR EACH ROW
EXECUTE FUNCTION public.reconcile_verification_decision();



CREATE OR REPLACE FUNCTION public.trip_push_recipients(
  p_trip_id UUID,
  p_exclude TEXT
) RETURNS TEXT[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT COALESCE(ARRAY(
    SELECT DISTINCT uid FROM (
      SELECT creator_id AS uid FROM public.trips WHERE id = p_trip_id
      UNION
      SELECT user_id FROM public.trip_participants
      WHERE trip_id = p_trip_id
        AND status NOT IN ('cancelled', 'completed', 'no_show')
    ) members
    WHERE uid IS DISTINCT FROM p_exclude
      AND NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE (b.blocker_id = uid AND b.blocked_id = p_exclude)
           OR (b.blocker_id = p_exclude AND b.blocked_id = uid)
      )
  ), '{}');
$$;
REVOKE ALL ON FUNCTION public.trip_push_recipients(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;


CREATE OR REPLACE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (user_id TEXT, full_name TEXT, faculty TEXT, role TEXT,
               seats_reserved INT, status TEXT, avatar_key TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  WITH caller AS (
    SELECT user_id, gender FROM public.user_profiles
    WHERE user_id = public.current_auth_user_id()
      AND student_status = 'verified'
      AND (restricted_until IS NULL OR restricted_until <= now())
  ), trip AS (
    SELECT t.*,
      (t.creator_id = (SELECT user_id FROM caller)
       OR EXISTS (SELECT 1 FROM public.trip_participants cp
                  WHERE cp.trip_id = t.id
                    AND cp.user_id = (SELECT user_id FROM caller)
                    AND cp.status <> 'cancelled')) AS is_member
    FROM public.trips t WHERE t.id = p_trip_id
  )
  SELECT tp.user_id,
         CASE WHEN (SELECT is_member FROM trip) THEN up.full_name
              ELSE split_part(TRIM(up.full_name), ' ', 1) END,
         up.faculty, tp.role, tp.seats_reserved, tp.status, up.avatar_key
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND EXISTS (SELECT 1 FROM caller)
    AND (
      (SELECT is_member FROM trip)
      OR (
        (SELECT status FROM trip) = 'matching'
        AND (SELECT seats_available FROM trip) > 0
        AND (SELECT departure_window_end FROM trip) > now()
        AND ((SELECT gender_policy FROM trip) = 'any'
          OR ((SELECT gender_policy FROM trip) = 'female_only'
              AND (SELECT gender FROM caller) = 'female')
          OR ((SELECT gender_policy FROM trip) = 'male_only'
              AND (SELECT gender FROM caller) = 'male'))
        AND NOT EXISTS (
          SELECT 1 FROM public.user_blocks b
          WHERE (b.blocker_id = (SELECT user_id FROM caller)
                 AND (b.blocked_id = (SELECT creator_id FROM trip)
                      OR b.blocked_id IN (SELECT user_id FROM public.trip_participants
                                          WHERE trip_id = p_trip_id AND status <> 'cancelled')))
             OR (b.blocked_id = (SELECT user_id FROM caller)
                 AND (b.blocker_id = (SELECT creator_id FROM trip)
                      OR b.blocker_id IN (SELECT user_id FROM public.trip_participants
                                          WHERE trip_id = p_trip_id AND status <> 'cancelled')))
        )
      )
    )
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;
REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;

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
  -- Server-generated PIN + share token (2026-12-17): both were
  -- client-supplied with no format check (pin CHAR(4) only), so a
  -- direct insert could set boarding_pin='1234' (guessable
  -- co-presence proof gating rating/pay/tracking) or a non-digit
  -- pin the meetup UI (requires ^\d{4}$) can never submit --
  -- boarding bricked -- and share_token='a', readable by anyone
  -- anon via get_trip_by_share_token. Clients never read either
  -- back (insert selects id only; creator PIN via
  -- get_trip_boarding_pin RPC; token column unreadable), so
  -- overwrite unconditionally on every insert path, before the
  -- admin/service bypass, like the vehicle snapshot above.
  -- gen_random_bytes lives in extensions; this function's
  -- search_path is public only, so qualify it.
  IF TG_OP = 'INSERT' THEN
    NEW.boarding_pin := (1000 + floor(random() * 9000))::int::text;
    NEW.share_token := encode(extensions.gen_random_bytes(16), 'hex');
  END IF;
  -- Actual fare is never client-set (2026-12-17): guard pinned
  -- actual_total_fare_egp on UPDATE but INSERT took it verbatim
  -- (CHECK 0..20000), and guard_settlement_insert computes the
  -- rider_split cash share from coalesce(actual, estimated) while
  -- sonar/lobby only ever show riders the estimated fare. A creator
  -- inserting estimated=160/actual=20000 via direct PostgREST made
  -- every rider's server-computed share ~125x the advertised split.
  -- No legitimate writer sets it (clients send null, room-convert
  -- omits it, UPDATE is pinned), so null it on every insert path
  -- before the admin/service bypass, like the snapshot/PIN above.
  IF TG_OP = 'INSERT' THEN
    NEW.actual_total_fare_egp := NULL;
    -- Estimated fare likewise (2026-12-17): never displayed to
    -- riders before joining and every real writer sends null, but
    -- settlement/summary fall back to it when actual is null, so a
    -- client-supplied estimate became an unconsented authoritative
    -- share. Null it on every insert path too.
    NEW.estimated_total_fare_egp := NULL;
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
    -- Window bounds (2026-12-17): every legitimate client writer
    -- publishes start=now, end=start+30min (commute/new) or copies a
    -- commute-intent window of the same shape (matches); there is no
    -- trip-scheduling UI, and room-convert inserts as postgres and
    -- bypasses this branch above. The old start ceiling (now()+7d)
    -- plus the 24h duration CHECK let a direct PostgREST insert park
    -- a trip in sonar for a week: reserve/chat/meetup gates check
    -- only departure_window_end, so riders could join, chat, and
    -- PIN-board days before the stated departure while locked out of
    -- other trips. Cap start at now()+1h (device clock-skew headroom)
    -- and duration at 1h (2x the legitimate 30min); the now()-1h
    -- floor stays for stale intent windows.
    IF NEW.departure_window_start < now() - interval '1 hour'
       OR NEW.departure_window_start > now() + interval '1 hour'
       OR NEW.departure_window_end > NEW.departure_window_start + interval '1 hour' THEN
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

    -- Destination corridor whitelist (2026-12-17 audit): label/point/
    -- polyline were client-forgeable; a polyline threaded through all
    -- corridors matched every intent via ST_DWithin. Clients only
    -- publish the 8 fixed corridors; canonicalize point, null polyline.
    NEW.route_polyline := NULL;
    NEW.estimated_distance_km := NULL;
    CASE NEW.destination_label
      WHEN 'مدينة نصر' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.326 30.0566)');
      WHEN 'الكوربة ومصر الجديدة' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.3256 30.0919)');
      WHEN 'التجمع الخامس' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.4289 30.0074)');
      WHEN 'المعادي' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.2769 29.9602)');
      WHEN 'الدقي والزمالك' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.2119 30.0383)');
      WHEN 'الرحاب' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.4873 30.0561)');
      WHEN 'مدينتي' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.63 30.0917)');
      WHEN 'العبور' THEN NEW.destination_point := extensions.ST_GeogFromText('POINT(31.4733 30.229)');
      ELSE RAISE EXCEPTION 'invalid_destination' USING ERRCODE = '23514';
    END CASE;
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

