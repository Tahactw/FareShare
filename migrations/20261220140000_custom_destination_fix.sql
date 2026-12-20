-- Custom («أخرى») destination fix (Taha live bug 2026-12-20 20:33,
-- issue #1444): #1439 shipped the free-text picker client-only, but
-- trips/commute_intents destination_label CHECKs pin the 8 corridors,
-- destination_point is NOT NULL, guard_trip_write raised
-- invalid_destination for any other label, and participants
-- dropoff_label was corridor-pinned -- so creating a group with a
-- written destination («جيزة») always failed live.
--
-- Fix: written labels (1-50 chars) allowed on trips, intents and
-- participant dropoff; corridor labels keep their pinned points;
-- written labels pin destination_point to the campus-area fallback
-- POINT(31.34 30.0511) in guard_trip_write and in the point CHECKs,
-- so a forged point still cannot be stored under any label.
-- Coordinator applies to Supabase; merging alone changes nothing.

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
    -- Max-wait enforcement (remy-work 2026-12-17, NEXT QUEUE item;
    -- Gemini 3.1 Pro GO-WITH-EDITS): the wait picker offers 5..30
    -- minutes and commute/new publishes end=start+max_wait, but
    -- nothing tied max_wait_minutes to the window -- a direct
    -- PostgREST insert could state max_wait=5 (or 60, the table
    -- CHECK ceiling) with a 60-minute window, parking in sonar and
    -- locking joiners out for up to an hour. Clamp, do not raise:
    -- legacy /matches publishes copy an intent window that may be
    -- wider than its max_wait, and raising would brick them with an
    -- unmapped error; clamping keeps the publish working with the
    -- stated wait. GREATEST(start, now()) so a stale-start intent
    -- still gets its wait from publish time; a window whose end is
    -- already past is never revived. Room-convert/admin bypass
    -- above unchanged.
    NEW.max_wait_minutes := LEAST(GREATEST(coalesce(NEW.max_wait_minutes, 15), 5), 30);
    IF NEW.departure_window_end IS NOT NULL AND NEW.departure_window_start IS NOT NULL
       AND NEW.departure_window_end > now() THEN
      NEW.departure_window_end := LEAST(
        NEW.departure_window_end,
        GREATEST(NEW.departure_window_start, now())
          + make_interval(mins => NEW.max_wait_minutes)
      );
    END IF;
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
      ELSE
        -- Taha 2026-12-20 «أخرى»: written destination. Label is the
        -- student's own words (1-50 chars); point pinned to the
        -- campus-area fallback so matching/display stay honest.
        IF NEW.destination_label IS NULL
           OR char_length(btrim(NEW.destination_label)) < 1
           OR char_length(NEW.destination_label) > 50 THEN
          RAISE EXCEPTION 'invalid_destination' USING ERRCODE = '23514';
        END IF;
        NEW.destination_label := btrim(NEW.destination_label);
        NEW.destination_point := extensions.ST_GeogFromText('POINT(31.34 30.0511)');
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
     AND (OLD.status NOT IN ('matching', 'locked') OR NOT EXISTS (
       SELECT 1 FROM public.campus_meetup_points mp
       WHERE mp.id = NEW.meetup_point_id AND mp.campus_id = OLD.campus_id
         AND mp.is_active
     )) THEN
    NEW.meetup_point_id := OLD.meetup_point_id;
  END IF;
  IF NOT (
    NEW.status = OLD.status
    OR (OLD.status = 'matching' AND NEW.status = 'locked')
    OR (OLD.status = 'locked' AND NEW.status = 'boarding')
    OR (OLD.status = 'boarding' AND NEW.status = 'in_progress')
    OR (OLD.status = 'in_progress' AND NEW.status = 'completed')
  ) THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$function$;

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_destination_corridor;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_corridor
  CHECK (char_length(btrim(destination_label)) BETWEEN 1 AND 50);

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_destination_corridor;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_corridor
  CHECK (char_length(btrim(destination_label)) BETWEEN 1 AND 50);

ALTER TABLE public.trip_participants
  DROP CONSTRAINT IF EXISTS chk_participants_dropoff_corridor;
ALTER TABLE public.trip_participants
  ADD CONSTRAINT chk_participants_dropoff_corridor
  CHECK (dropoff_label IS NULL
         OR char_length(btrim(dropoff_label)) BETWEEN 1 AND 50);

ALTER TABLE public.trips
  DROP CONSTRAINT IF EXISTS chk_trips_destination_point_corridor;
ALTER TABLE public.trips
  ADD CONSTRAINT chk_trips_destination_point_corridor
  CHECK (
    destination_point = extensions.ST_GeogFromText(
      CASE destination_label
        WHEN 'مدينة نصر' THEN 'POINT(31.326 30.0566)'
        WHEN 'الكوربة ومصر الجديدة' THEN 'POINT(31.3256 30.0919)'
        WHEN 'التجمع الخامس' THEN 'POINT(31.4289 30.0074)'
        WHEN 'المعادي' THEN 'POINT(31.2769 29.9602)'
        WHEN 'الدقي والزمالك' THEN 'POINT(31.2119 30.0383)'
        WHEN 'الرحاب' THEN 'POINT(31.4873 30.0561)'
        WHEN 'مدينتي' THEN 'POINT(31.63 30.0917)'
        WHEN 'العبور' THEN 'POINT(31.4733 30.229)'
        ELSE 'POINT(31.34 30.0511)'
      END
    )
  );

ALTER TABLE public.commute_intents
  DROP CONSTRAINT IF EXISTS chk_intents_destination_point_corridor;
ALTER TABLE public.commute_intents
  ADD CONSTRAINT chk_intents_destination_point_corridor
  CHECK (
    destination_point = extensions.ST_GeogFromText(
      CASE destination_label
        WHEN 'مدينة نصر' THEN 'POINT(31.326 30.0566)'
        WHEN 'الكوربة ومصر الجديدة' THEN 'POINT(31.3256 30.0919)'
        WHEN 'التجمع الخامس' THEN 'POINT(31.4289 30.0074)'
        WHEN 'المعادي' THEN 'POINT(31.2769 29.9602)'
        WHEN 'الدقي والزمالك' THEN 'POINT(31.2119 30.0383)'
        WHEN 'الرحاب' THEN 'POINT(31.4873 30.0561)'
        WHEN 'مدينتي' THEN 'POINT(31.63 30.0917)'
        WHEN 'العبور' THEN 'POINT(31.4733 30.229)'
        ELSE 'POINT(31.34 30.0511)'
      END
    )
  );
