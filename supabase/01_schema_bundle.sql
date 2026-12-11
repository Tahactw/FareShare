-- FareShare Supabase bundle — generated 2026-12-11 from migrations/ (45 files, ordered)
-- Adaptations: auth."user" FK dropped (user_id stays TEXT = Supabase auth uuid as text);
-- auth.uid()::text; admin bootstrap excluded (see 99_admin_template.sql); storage bucket+policies are in 02_storage.sql — run it after this file.
-- Run once in Supabase SQL Editor on a FRESH project. NOT idempotent as a whole.

-- ===== migrations/20261209163000_init_fareshare.sql =====
CREATE EXTENSION IF NOT EXISTS "postgis" WITH SCHEMA extensions CASCADE;
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions CASCADE;

CREATE OR REPLACE FUNCTION public.current_auth_user_id()
RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT auth.uid()::text;
$$;

CREATE TABLE public.campuses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  allowed_email_domains TEXT[] NOT NULL,
  center_point GEOGRAPHY(POINT, 4326) NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE public.campus_meetup_points (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id UUID NOT NULL REFERENCES public.campuses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  landmark_hint TEXT NOT NULL,
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE public.user_profiles (
  user_id TEXT PRIMARY KEY, -- Supabase: = auth.users.id::text, FK dropped (uuid vs text)
  campus_id UUID NOT NULL REFERENCES public.campuses(id),
  full_name TEXT NOT NULL,
  university_email TEXT UNIQUE,
  phone_e164 TEXT UNIQUE NOT NULL,
  phone_verified BOOLEAN NOT NULL DEFAULT FALSE,
  faculty TEXT NOT NULL,
  graduation_year INT,
  gender TEXT NOT NULL CHECK (gender IN ('male', 'female', 'unspecified')),
  role_flags TEXT[] NOT NULL DEFAULT ARRAY['student'],
  student_status TEXT NOT NULL DEFAULT 'unverified'
    CHECK (student_status IN ('unverified', 'pending_review', 'verified', 'suspended')),
  driver_status TEXT NOT NULL DEFAULT 'none'
    CHECK (driver_status IN ('none', 'pending_review', 'verified', 'rejected', 'suspended')),
  instapay_handle TEXT,
  wallet_phone TEXT,
  push_subscription JSONB,
  rating_avg NUMERIC(3,2) NOT NULL DEFAULT 5.00,
  rating_count INT NOT NULL DEFAULT 0,
  no_show_count INT NOT NULL DEFAULT 0,
  restricted_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.verification_submissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  submission_type TEXT NOT NULL CHECK (submission_type IN ('student_id', 'driver_license', 'vehicle_registration')),
  s3_object_key TEXT NOT NULL,
  extracted_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  reviewed_by TEXT REFERENCES public.user_profiles(user_id),
  rejection_reason TEXT,
  expires_at DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE TABLE public.vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  driver_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  make TEXT NOT NULL,
  model TEXT NOT NULL,
  model_year INT NOT NULL,
  color TEXT NOT NULL,
  plate_number TEXT NOT NULL,
  max_passenger_seats INT NOT NULL CHECK (max_passenger_seats BETWEEN 1 AND 6),
  has_ac BOOLEAN NOT NULL DEFAULT TRUE,
  photo_s3_key TEXT,
  verification_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'inactive')),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campus_id UUID NOT NULL REFERENCES public.campuses(id),
  creator_id TEXT NOT NULL REFERENCES public.user_profiles(user_id),
  trip_mode TEXT NOT NULL CHECK (trip_mode IN ('driver_carpool', 'rider_split')),
  vehicle_id UUID REFERENCES public.vehicles(id),
  meetup_point_id UUID NOT NULL REFERENCES public.campus_meetup_points(id),
  destination_label TEXT NOT NULL,
  destination_point GEOGRAPHY(POINT, 4326) NOT NULL,
  route_polyline GEOGRAPHY(LINESTRING, 4326),
  estimated_distance_km NUMERIC(6,2),
  departure_window_start TIMESTAMPTZ NOT NULL,
  departure_window_end TIMESTAMPTZ NOT NULL,
  max_wait_minutes INT NOT NULL DEFAULT 15 CHECK (max_wait_minutes BETWEEN 5 AND 60),
  total_seats INT NOT NULL CHECK (total_seats BETWEEN 1 AND 6),
  seats_available INT NOT NULL CHECK (seats_available >= 0),
  gender_policy TEXT NOT NULL DEFAULT 'any' CHECK (gender_policy IN ('any', 'female_only', 'male_only')),
  price_per_seat_egp NUMERIC(8,2),
  estimated_total_fare_egp NUMERIC(8,2),
  actual_total_fare_egp NUMERIC(8,2),
  status TEXT NOT NULL DEFAULT 'matching'
    CHECK (status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed', 'cancelled')),
  boarding_pin CHAR(4) NOT NULL,
  share_token TEXT UNIQUE NOT NULL DEFAULT encode(gen_random_bytes(16), 'hex'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_trips_active_geo ON public.trips USING GIST (destination_point) WHERE status IN ('matching', 'locked');
CREATE INDEX idx_trips_route_geo ON public.trips USING GIST (route_polyline) WHERE status IN ('matching', 'locked');
CREATE INDEX idx_trips_window ON public.trips (campus_id, status, departure_window_start, departure_window_end);

CREATE TABLE public.commute_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  campus_id UUID NOT NULL REFERENCES public.campuses(id),
  preferred_mode TEXT NOT NULL CHECK (preferred_mode IN ('either', 'driver_carpool', 'rider_split')),
  destination_label TEXT NOT NULL,
  destination_point GEOGRAPHY(POINT, 4326) NOT NULL,
  departure_window_start TIMESTAMPTZ NOT NULL,
  departure_window_end TIMESTAMPTZ NOT NULL,
  max_wait_minutes INT NOT NULL DEFAULT 15,
  seats_needed INT NOT NULL DEFAULT 1 CHECK (seats_needed BETWEEN 1 AND 3),
  gender_policy TEXT NOT NULL DEFAULT 'any' CHECK (gender_policy IN ('any', 'female_only', 'male_only')),
  status TEXT NOT NULL DEFAULT 'searching' CHECK (status IN ('searching', 'matched', 'expired', 'cancelled')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX idx_one_active_intent_per_user
  ON public.commute_intents (user_id) WHERE status = 'searching';

CREATE TABLE public.trip_participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  intent_id UUID REFERENCES public.commute_intents(id),
  role TEXT NOT NULL CHECK (role IN ('driver', 'rider', 'split_host')),
  seats_reserved INT NOT NULL DEFAULT 1 CHECK (seats_reserved BETWEEN 1 AND 3),
  dropoff_label TEXT,
  dropoff_point GEOGRAPHY(POINT, 4326),
  status TEXT NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('requested', 'confirmed', 'arrived_meetup', 'boarded', 'completed', 'cancelled', 'no_show')),
  arrived_at TIMESTAMPTZ,
  boarded_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  UNIQUE (trip_id, user_id)
);

CREATE TABLE public.trip_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES public.user_profiles(user_id),
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'quick_status', 'system')),
  body TEXT NOT NULL CHECK (char_length(body) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.settlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  payer_id TEXT NOT NULL REFERENCES public.user_profiles(user_id),
  payee_id TEXT NOT NULL REFERENCES public.user_profiles(user_id),
  gross_amount_egp NUMERIC(8,2) NOT NULL,
  platform_fee_egp NUMERIC(8,2) NOT NULL DEFAULT 0.00,
  net_payee_amount_egp NUMERIC(8,2) NOT NULL,
  calculation_breakdown JSONB NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'cash' CHECK (payment_method IN ('cash', 'instapay', 'mobile_wallet', 'in_app_card')),
  payer_marked_paid_at TIMESTAMPTZ,
  payee_confirmed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'payer_sent', 'settled', 'disputed', 'waived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.safety_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID REFERENCES public.trips(id),
  reporter_id TEXT NOT NULL REFERENCES public.user_profiles(user_id),
  reported_user_id TEXT REFERENCES public.user_profiles(user_id),
  category TEXT NOT NULL CHECK (category IN ('no_show', 'unsafe_driving', 'harassment', 'fare_dispute', 'vehicle_mismatch', 'other')),
  severity TEXT NOT NULL DEFAULT 'medium' CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.user_blocks (
  blocker_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  blocked_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user_id TEXT := public.current_auth_user_id();
  v_trip public.trips;
  v_profile public.user_profiles;
  v_participant public.trip_participants;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching' THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;

  IF v_trip.seats_available < p_seats THEN
    RAISE EXCEPTION 'Insufficient seats available';
  END IF;

  UPDATE public.trips
  SET seats_available = seats_available - p_seats,
      updated_at = NOW()
  WHERE id = p_trip_id;

  INSERT INTO public.trip_participants (trip_id, user_id, intent_id, role, seats_reserved, dropoff_label, status)
  VALUES (p_trip_id, v_user_id, p_intent_id, 'rider', p_seats, p_dropoff_label, 'confirmed')
  RETURNING * INTO v_participant;

  IF p_intent_id IS NOT NULL THEN
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$$;

ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commute_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Verified students read active matching trips"
  ON public.trips FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.user_profiles up
      WHERE up.user_id = public.current_auth_user_id() AND up.student_status = 'verified'
    )
    AND status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed')
  );

CREATE POLICY "Participants read lobby messages"
  ON public.trip_messages FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.trip_participants tp
      WHERE tp.trip_id = trip_messages.trip_id
        AND tp.user_id = public.current_auth_user_id()
        AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded', 'completed')
    )
  );
CREATE OR REPLACE FUNCTION public.find_matching_trips(p_intent_id UUID)
RETURNS TABLE (
    trip_id UUID,
    score NUMERIC,
    seats_available INT,
    departure_window_start TIMESTAMPTZ,
    price_per_seat_egp NUMERIC,
    destination_label TEXT,
    trip_mode TEXT
)
LANGUAGE plpgsql
STABLE
AS $function$
DECLARE
    v_caller_id TEXT := public.current_auth_user_id();
    v_intent public.commute_intents%ROWTYPE;
    v_caller_gender public.user_profiles.gender%TYPE;
    v_caller_faculty public.user_profiles.faculty%TYPE;
BEGIN
    SELECT ci.*
    INTO v_intent
    FROM public.commute_intents AS ci
    WHERE ci.id = p_intent_id
      AND ci.user_id = v_caller_id
      AND ci.status = 'searching';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Commute intent not found, not owned by the caller, or not searching';
    END IF;

    SELECT up.gender, up.faculty
    INTO v_caller_gender, v_caller_faculty
    FROM public.user_profiles AS up
    WHERE up.user_id = v_caller_id;

    RETURN QUERY
    WITH eligible AS (
        SELECT
            t.id AS matched_trip_id,
            t.seats_available AS matched_seats_available,
            t.departure_window_start AS matched_departure_window_start,
            t.price_per_seat_egp AS matched_price_per_seat_egp,
            t.destination_label AS matched_destination_label,
            t.trip_mode AS matched_trip_mode,
            LEAST(
                ST_Distance(t.destination_point, v_intent.destination_point),
                COALESCE(
                    CASE
                        WHEN t.route_polyline IS NOT NULL THEN
                            ST_Distance(t.route_polyline, v_intent.destination_point)
                    END,
                    ST_Distance(t.destination_point, v_intent.destination_point)
                )
            )::NUMERIC AS distance_m,
            (
                ABS(
                    EXTRACT(
                        EPOCH FROM (
                            t.departure_window_start - v_intent.departure_window_start
                        )
                    )
                ) / 60.0
            )::NUMERIC AS start_difference_minutes,
            creator.rating_avg AS creator_rating_avg,
            creator.faculty AS creator_faculty
        FROM public.trips AS t
        LEFT JOIN public.user_profiles AS creator
            ON creator.user_id = t.creator_id
        WHERE t.campus_id = v_intent.campus_id
          AND t.status = 'matching'
          AND t.seats_available >= v_intent.seats_needed
          AND t.departure_window_start <= v_intent.departure_window_end
          AND t.departure_window_end >= v_intent.departure_window_start
          AND (
              v_intent.preferred_mode = 'either'
              OR t.trip_mode = v_intent.preferred_mode
          )
          AND (
              t.gender_policy = 'any'
              OR t.gender_policy = v_caller_gender
          )
          AND (
              v_intent.gender_policy = 'any'
              OR v_intent.gender_policy = creator.gender
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.user_blocks AS b
              WHERE (
                  b.blocker_id = v_caller_id
                  AND b.blocked_id = t.creator_id
              )
              OR (
                  b.blocker_id = t.creator_id
                  AND b.blocked_id = v_caller_id
              )
          )
          AND (
              ST_DWithin(
                  t.destination_point,
                  v_intent.destination_point,
                  2500
              )
              OR (
                  t.route_polyline IS NOT NULL
                  AND ST_DWithin(
                      t.route_polyline,
                      v_intent.destination_point,
                      1500
                  )
              )
          )
    ),
    scored AS (
        SELECT
            e.*,
            (
                0.45 * (1 - LEAST(e.distance_m / 2500, 1))
                + 0.30 * (
                    1 - LEAST(e.start_difference_minutes / 120, 1)
                )
                + 0.15 * (
                    COALESCE(e.creator_rating_avg, 0)::NUMERIC / 5
                )
                + 0.10 * (
                    CASE
                        WHEN e.creator_faculty = v_caller_faculty THEN 1
                        ELSE 0
                    END
                )
            )::NUMERIC AS match_score
        FROM eligible AS e
    )
    SELECT
        s.matched_trip_id,
        s.match_score,
        s.matched_seats_available::INT,
        s.matched_departure_window_start,
        s.matched_price_per_seat_egp::NUMERIC,
        s.matched_destination_label::TEXT,
        s.matched_trip_mode::TEXT
    FROM scored AS s
    ORDER BY s.match_score DESC
    LIMIT 20;
END;
$function$;

CREATE POLICY user_profiles_select_own_or_admin
ON public.user_profiles
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR EXISTS (
        SELECT 1
        FROM public.user_profiles AS a
        WHERE a.user_id = public.current_auth_user_id()
          AND 'admin' = ANY(a.role_flags)
    )
);

CREATE POLICY user_profiles_insert_own
ON public.user_profiles
FOR INSERT
WITH CHECK (user_id = public.current_auth_user_id());

CREATE POLICY user_profiles_update_own
ON public.user_profiles
FOR UPDATE
USING (user_id = public.current_auth_user_id())
WITH CHECK (user_id = public.current_auth_user_id());

CREATE POLICY verification_submissions_select_own_or_admin
ON public.verification_submissions
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR EXISTS (
        SELECT 1
        FROM public.user_profiles AS a
        WHERE a.user_id = public.current_auth_user_id()
          AND 'admin' = ANY(a.role_flags)
    )
);

CREATE POLICY verification_submissions_insert_own
ON public.verification_submissions
FOR INSERT
WITH CHECK (user_id = public.current_auth_user_id());

CREATE POLICY verification_submissions_update_admin
ON public.verification_submissions
FOR UPDATE
USING (
    EXISTS (
        SELECT 1
        FROM public.user_profiles AS a
        WHERE a.user_id = public.current_auth_user_id()
          AND 'admin' = ANY(a.role_flags)
    )
)
WITH CHECK (
    EXISTS (
        SELECT 1
        FROM public.user_profiles AS a
        WHERE a.user_id = public.current_auth_user_id()
          AND 'admin' = ANY(a.role_flags)
    )
);

CREATE POLICY vehicles_select_own
ON public.vehicles
FOR SELECT
USING (driver_id = public.current_auth_user_id());

CREATE POLICY vehicles_insert_own
ON public.vehicles
FOR INSERT
WITH CHECK (driver_id = public.current_auth_user_id());

CREATE POLICY vehicles_update_own
ON public.vehicles
FOR UPDATE
USING (driver_id = public.current_auth_user_id())
WITH CHECK (driver_id = public.current_auth_user_id());

CREATE POLICY vehicles_delete_own
ON public.vehicles
FOR DELETE
USING (driver_id = public.current_auth_user_id());

CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND EXISTS (
        SELECT 1
        FROM public.user_profiles AS up
        WHERE up.user_id = public.current_auth_user_id()
          AND up.student_status = 'verified'
    )
);

CREATE POLICY trips_update_creator
ON public.trips
FOR UPDATE
USING (creator_id = public.current_auth_user_id())
WITH CHECK (creator_id = public.current_auth_user_id());

CREATE POLICY trips_delete_creator
ON public.trips
FOR DELETE
USING (creator_id = public.current_auth_user_id());

CREATE POLICY commute_intents_select_own
ON public.commute_intents
FOR SELECT
USING (user_id = public.current_auth_user_id());

CREATE POLICY commute_intents_insert_own
ON public.commute_intents
FOR INSERT
WITH CHECK (user_id = public.current_auth_user_id());

CREATE POLICY commute_intents_update_own
ON public.commute_intents
FOR UPDATE
USING (user_id = public.current_auth_user_id())
WITH CHECK (user_id = public.current_auth_user_id());

CREATE POLICY trip_participants_select_participant_or_creator
ON public.trip_participants
FOR SELECT
USING (
    EXISTS (
        SELECT 1
        FROM public.trip_participants AS tp
        WHERE tp.trip_id = trip_participants.trip_id
          AND tp.user_id = public.current_auth_user_id()
    )
    OR EXISTS (
        SELECT 1
        FROM public.trips AS t
        WHERE t.id = trip_participants.trip_id
          AND t.creator_id = public.current_auth_user_id()
    )
);

CREATE POLICY trip_participants_update_own
ON public.trip_participants
FOR UPDATE
USING (user_id = public.current_auth_user_id())
WITH CHECK (user_id = public.current_auth_user_id());

CREATE POLICY trip_messages_insert_active_participant
ON public.trip_messages
FOR INSERT
WITH CHECK (
    sender_id = public.current_auth_user_id()
    AND EXISTS (
        SELECT 1
        FROM public.trip_participants AS tp
        WHERE tp.trip_id = trip_messages.trip_id
          AND tp.user_id = public.current_auth_user_id()
          AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded')
    )
);

CREATE POLICY settlements_select_payer_or_payee
ON public.settlements
FOR SELECT
USING (
    payer_id = public.current_auth_user_id()
    OR payee_id = public.current_auth_user_id()
);

CREATE POLICY safety_reports_insert_reporter
ON public.safety_reports
FOR INSERT
WITH CHECK (reporter_id = public.current_auth_user_id());

CREATE POLICY safety_reports_select_own_or_admin
ON public.safety_reports
FOR SELECT
USING (
    reporter_id = public.current_auth_user_id()
    OR EXISTS (
        SELECT 1
        FROM public.user_profiles AS a
        WHERE a.user_id = public.current_auth_user_id()
          AND 'admin' = ANY(a.role_flags)
    )
);

CREATE POLICY user_blocks_select_own
ON public.user_blocks
FOR SELECT
USING (blocker_id = public.current_auth_user_id());

CREATE POLICY user_blocks_insert_own
ON public.user_blocks
FOR INSERT
WITH CHECK (blocker_id = public.current_auth_user_id());

CREATE POLICY user_blocks_delete_own
ON public.user_blocks
FOR DELETE
USING (blocker_id = public.current_auth_user_id());

CREATE POLICY campuses_select_authenticated
ON public.campuses
FOR SELECT
USING (public.current_auth_user_id() IS NOT NULL);

CREATE POLICY campus_meetup_points_select_authenticated
ON public.campus_meetup_points
FOR SELECT
USING (public.current_auth_user_id() IS NOT NULL);

DO $do$
DECLARE
    role_name TEXT;
BEGIN
    FOREACH role_name IN ARRAY ARRAY['authenticated', 'anon', 'service_role']
    LOOP
        IF EXISTS (
            SELECT 1
            FROM pg_roles
            WHERE rolname = role_name
        ) THEN
            EXECUTE format(
                'GRANT USAGE ON SCHEMA public TO %I',
                role_name
            );

            EXECUTE format(
                'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE '
                || 'public.campuses, '
                || 'public.campus_meetup_points, '
                || 'public.user_profiles, '
                || 'public.verification_submissions, '
                || 'public.vehicles, '
                || 'public.trips, '
                || 'public.commute_intents, '
                || 'public.trip_participants, '
                || 'public.trip_messages, '
                || 'public.settlements, '
                || 'public.safety_reports, '
                || 'public.user_blocks TO %I',
                role_name
            );

            EXECUTE format(
                'GRANT EXECUTE ON FUNCTION public.current_auth_user_id() TO %I',
                role_name
            );

            EXECUTE format(
                'GRANT EXECUTE ON FUNCTION public.find_matching_trips(UUID) TO %I',
                role_name
            );
        END IF;
    END LOOP;
END;
$do$;

INSERT INTO public.campuses (
    name,
    slug,
    allowed_email_domains,
    center_point
)
VALUES (
    'Heliopolis University',
    'heliopolis-university',
    ARRAY['hu.edu.eg'],
    ST_SetSRID(ST_MakePoint(31.3339, 30.1296), 4326)::geography
)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.campus_meetup_points (
    campus_id,
    name,
    landmark_hint,
    location
)
SELECT
    (
        SELECT c.id
        FROM public.campuses AS c
        WHERE c.slug = 'heliopolis-university'
    ),
    v.name,
    v.landmark_hint,
    v.location
FROM (
    VALUES
        (
            'Main Gate Pickup',
            'البوابة الرئيسية على الطريق',
            ST_SetSRID(ST_MakePoint(31.3345, 30.1302), 4326)::geography
        ),
        (
            'Engineering Building Gate',
            'بوابة مبنى الهندسة',
            ST_SetSRID(ST_MakePoint(31.3330, 30.1288), 4326)::geography
        ),
        (
            'Back Gate',
            'البوابة الخلفية',
            ST_SetSRID(ST_MakePoint(31.3328, 30.1310), 4326)::geography
        )
) AS v(name, landmark_hint, location);
-- ===== SKIPPED migrations/20261209171000_admin_bootstrap.sql (admin bootstrap: use 99_admin_template.sql after Taha registers) =====
-- ===== migrations/20261209174500_public_reads.sql =====
-- Public browsing: visitors can read campuses, meetup points and open trips
-- (the landing page promises "شوف الرحلات الأول" before signing up).
GRANT SELECT ON public.campuses TO anon;
GRANT SELECT ON public.campus_meetup_points TO anon;
GRANT SELECT ON public.trips TO anon;

DROP POLICY IF EXISTS campuses_select_anon ON public.campuses;
CREATE POLICY campuses_select_anon ON public.campuses
  FOR SELECT TO anon USING (is_active = true);

DROP POLICY IF EXISTS meetup_points_select_anon ON public.campus_meetup_points;
CREATE POLICY meetup_points_select_anon ON public.campus_meetup_points
  FOR SELECT TO anon USING (is_active = true);

DROP POLICY IF EXISTS trips_select_anon_matching ON public.trips;
CREATE POLICY trips_select_anon_matching ON public.trips
  FOR SELECT TO anon USING (status = 'matching');

-- ===== migrations/20261209180000_fix_rls_recursion.sql =====
-- Fix: RLS policies that EXISTS-query public.user_profiles (including the
-- user_profiles policy querying itself) trigger Postgres error 42P17
-- "infinite recursion detected in policy for relation user_profiles".
-- Replace those subqueries with SECURITY DEFINER helpers that read the
-- caller's profile without re-entering RLS.

CREATE OR REPLACE FUNCTION public.current_user_is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE user_id = public.current_auth_user_id()
      AND 'admin' = ANY(role_flags)
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_is_verified()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_profiles
    WHERE user_id = public.current_auth_user_id()
      AND student_status = 'verified'
  );
$$;

GRANT EXECUTE ON FUNCTION public.current_user_is_admin() TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.current_user_is_verified() TO anon, authenticated, service_role;

ALTER FUNCTION public.find_matching_trips(UUID) SECURITY DEFINER;
ALTER FUNCTION public.find_matching_trips(UUID) SET search_path = public;

DROP POLICY IF EXISTS user_profiles_select_own_or_admin ON public.user_profiles;
CREATE POLICY user_profiles_select_own_or_admin
ON public.user_profiles
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
);

DROP POLICY IF EXISTS "Verified students read active matching trips" ON public.trips;
CREATE POLICY "Verified students read active matching trips"
  ON public.trips FOR SELECT
  USING (
    public.current_user_is_verified()
    AND status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed')
  );

DROP POLICY IF EXISTS verification_submissions_select_own_or_admin ON public.verification_submissions;
CREATE POLICY verification_submissions_select_own_or_admin
ON public.verification_submissions
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
);

DROP POLICY IF EXISTS verification_submissions_update_admin ON public.verification_submissions;
CREATE POLICY verification_submissions_update_admin
ON public.verification_submissions
FOR UPDATE
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());

DROP POLICY IF EXISTS trips_insert_verified_creator ON public.trips;
CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND public.current_user_is_verified()
);

DROP POLICY IF EXISTS safety_reports_select_own_or_admin ON public.safety_reports;
CREATE POLICY safety_reports_select_own_or_admin
ON public.safety_reports
FOR SELECT
USING (
    reporter_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
);

-- ===== migrations/20261209195500_safety_data_request.sql =====
-- Allow a dedicated safety-report category for privacy/data requests,
-- so the deletion path promised on /privacy has a real report type on /safety.
ALTER TABLE public.safety_reports
  DROP CONSTRAINT safety_reports_category_check;

ALTER TABLE public.safety_reports
  ADD CONSTRAINT safety_reports_category_check
  CHECK (category IN ('no_show', 'unsafe_driving', 'harassment', 'fare_dispute', 'vehicle_mismatch', 'other', 'data_request'));

-- ===== migrations/20261209202000_trip_ratings.sql =====
-- Real trip ratings: participants rate the trip creator (driver) after a trip.
-- Replaces the summary page's local-only rating stub. A trigger keeps
-- user_profiles.rating_avg / rating_count in sync for matching.

CREATE TABLE public.trip_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  rater_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  ratee_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  stars INT NOT NULL CHECK (stars BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (trip_id, rater_id)
);

ALTER TABLE public.trip_ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY trip_ratings_insert_participant ON public.trip_ratings
  FOR INSERT TO authenticated
  WITH CHECK (
    rater_id = public.current_auth_user_id()
    AND ratee_id <> rater_id
    AND EXISTS (
      SELECT 1 FROM public.trips t
      WHERE t.id = trip_id AND t.creator_id = trip_ratings.ratee_id
    )
    AND EXISTS (
      SELECT 1 FROM public.trip_participants tp
      WHERE tp.trip_id = trip_ratings.trip_id
        AND tp.user_id = trip_ratings.rater_id
        AND tp.status IN ('confirmed', 'arrived_meetup', 'boarded', 'completed')
    )
  );

CREATE POLICY trip_ratings_select_own ON public.trip_ratings
  FOR SELECT TO authenticated
  USING (
    rater_id = public.current_auth_user_id()
    OR ratee_id = public.current_auth_user_id()
    OR public.current_user_is_admin()
  );

CREATE OR REPLACE FUNCTION public.recompute_profile_rating()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.user_profiles p
  SET rating_avg = COALESCE(
        (SELECT ROUND(AVG(stars)::numeric, 2) FROM public.trip_ratings WHERE ratee_id = NEW.ratee_id),
        5.00
      ),
      rating_count = (SELECT COUNT(*) FROM public.trip_ratings WHERE ratee_id = NEW.ratee_id)
  WHERE p.user_id = NEW.ratee_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trip_ratings_recompute
  AFTER INSERT ON public.trip_ratings
  FOR EACH ROW
  EXECUTE FUNCTION public.recompute_profile_rating();

GRANT SELECT, INSERT ON TABLE public.trip_ratings TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.trip_ratings TO service_role;
GRANT EXECUTE ON FUNCTION public.recompute_profile_rating() TO authenticated, service_role;

-- ===== migrations/20261209203000_fix_participants_recursion_and_grants.sql =====
-- Authenticated-QA fixes (found by the end-to-end SDK test, 2026-12-09):
-- 1. trip_participants SELECT policy EXISTS-queried trip_participants itself,
--    so every read/update of participants — and every policy that checks
--    participation (trip_messages) — died with 42P17 infinite recursion.
--    Route those checks through a SECURITY DEFINER helper instead.
-- 2. settlements had NO insert/update policy at all: riders could never
--    create a settlement and drivers could never confirm one (RLS deny).
-- 3. find_matching_trips was ALTERed to SECURITY DEFINER with
--    search_path = public only, so PostGIS (extensions schema) vanished:
--    "function st_distance(extensions.geography, extensions.geography)
--    does not exist" on every match attempt.
-- 4. reserve_trip_seat never received an EXECUTE grant, so reserving a
--    seat was "permission denied for function" for every signed-in user.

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
  SELECT EXISTS (
    SELECT 1 FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = p_user_id
      AND (p_statuses IS NULL OR status = ANY(p_statuses))
  );
$$;

GRANT EXECUTE ON FUNCTION public.check_trip_participant(UUID, TEXT, TEXT[])
  TO anon, authenticated, service_role;

DROP POLICY IF EXISTS trip_participants_select_participant_or_creator
  ON public.trip_participants;
CREATE POLICY trip_participants_select_participant_or_creator
ON public.trip_participants
FOR SELECT
USING (
    user_id = public.current_auth_user_id()
    OR public.check_trip_participant(
         trip_participants.trip_id, public.current_auth_user_id()
       )
    OR EXISTS (
        SELECT 1
        FROM public.trips AS t
        WHERE t.id = trip_participants.trip_id
          AND t.creator_id = public.current_auth_user_id()
    )
);

DROP POLICY IF EXISTS "Participants read lobby messages" ON public.trip_messages;
CREATE POLICY "Participants read lobby messages"
  ON public.trip_messages FOR SELECT
  USING (
    public.check_trip_participant(
      trip_messages.trip_id,
      public.current_auth_user_id(),
      ARRAY['confirmed', 'arrived_meetup', 'boarded', 'completed']
    )
  );

DROP POLICY IF EXISTS trip_messages_insert_active_participant ON public.trip_messages;
CREATE POLICY trip_messages_insert_active_participant
ON public.trip_messages
FOR INSERT
WITH CHECK (
    sender_id = public.current_auth_user_id()
    AND public.check_trip_participant(
          trip_messages.trip_id,
          public.current_auth_user_id(),
          ARRAY['confirmed', 'arrived_meetup', 'boarded']
        )
);

CREATE POLICY settlements_insert_payer
ON public.settlements
FOR INSERT
WITH CHECK (
    payer_id = public.current_auth_user_id()
    AND public.check_trip_participant(
          settlements.trip_id,
          public.current_auth_user_id(),
          ARRAY['confirmed', 'arrived_meetup', 'boarded', 'completed']
        )
    AND EXISTS (
        SELECT 1 FROM public.trips AS t
        WHERE t.id = settlements.trip_id
          AND t.creator_id = settlements.payee_id
    )
);

CREATE POLICY settlements_update_payer_or_payee
ON public.settlements
FOR UPDATE
USING (
    payer_id = public.current_auth_user_id()
    OR payee_id = public.current_auth_user_id()
)
WITH CHECK (
    payer_id = public.current_auth_user_id()
    OR payee_id = public.current_auth_user_id()
);

ALTER FUNCTION public.find_matching_trips(UUID)
  SET search_path = public, extensions;

GRANT EXECUTE ON FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT)
  TO authenticated, service_role;

-- ===== migrations/20261209204000_admin_profile_update_policy.sql =====
-- Authenticated-QA fix #2 (2026-12-09): the admin verification flow was
-- silently broken. The admin page approves a submission (that table has an
-- admin policy) and then updates the student's user_profiles.student_status
-- — but user_profiles only had an update-own policy, so the admin's update
-- matched zero rows under RLS and reported success anyway. The student
-- stayed 'unverified' forever and reserve_trip_seat rejected them with
-- "Account not verified". Give admins a real update path.

CREATE POLICY user_profiles_update_admin
ON public.user_profiles
FOR UPDATE
TO authenticated
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());

-- ===== migrations/20261209205000_trips_cancelled_readable.sql =====
-- Authenticated-QA fix #3 (2026-12-09): a trip could never be cancelled.
-- The trips SELECT policy only makes rows visible in statuses
-- ('matching','locked','boarding','in_progress','completed'). The data API
-- updates rows with RETURNING, so an UPDATE that sets status='cancelled'
-- produces a row the caller can no longer select — and the whole write is
-- refused. The UI already has a cancelled state («الرحلة اتلغت»), so make
-- cancelled trips readable too; matching/browsing queries filter by
-- status='matching' themselves.

DROP POLICY IF EXISTS "Verified students read active matching trips" ON public.trips;
CREATE POLICY "Verified students read active matching trips"
  ON public.trips FOR SELECT
  USING (
    public.current_user_is_verified()
    AND status IN ('matching', 'locked', 'boarding', 'in_progress', 'completed', 'cancelled')
  );

-- ===== migrations/20261209210000_column_guards.sql =====
-- Authenticated-QA fix #4 (negative RLS tests, 2026-12-09): RLS is row-level,
-- not column-level, and three abuse cases were confirmed live against
-- production with a normal student account:
--   1. A student could UPDATE their own user_profiles row and add 'admin'
--      to role_flags (full privilege escalation) or rewrite rating_avg.
--   2. A settlement payer could forge payee_confirmed_at (fake dual-confirm).
-- Guard triggers: non-admin callers editing their own profile get the
-- protected columns silently reverted; settlement parties can only touch
-- their own side of the confirmation. Admins (and SQL migrations, where
-- current_auth_user_id() is NULL) are unaffected.

CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    NEW.student_status := OLD.student_status;
    NEW.driver_status := OLD.driver_status;
    NEW.role_flags := OLD.role_flags;
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
    NEW.no_show_count := OLD.no_show_count;
    NEW.restricted_until := OLD.restricted_until;
    NEW.phone_verified := OLD.phone_verified;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER user_profiles_guard_update
  BEFORE UPDATE ON public.user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_update();

CREATE OR REPLACE FUNCTION public.guard_settlement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF v_caller = OLD.payer_id THEN
    NEW.payee_confirmed_at := OLD.payee_confirmed_at;
  ELSIF v_caller = OLD.payee_id THEN
    NEW.payer_marked_paid_at := OLD.payer_marked_paid_at;
    NEW.payment_method := OLD.payment_method;
    NEW.gross_amount_egp := OLD.gross_amount_egp;
    NEW.net_payee_amount_egp := OLD.net_payee_amount_egp;
  END IF;
  IF NEW.status = 'settled' AND NEW.payee_confirmed_at IS NULL THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER settlements_guard_update
  BEFORE UPDATE ON public.settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_settlement_update();

GRANT EXECUTE ON FUNCTION public.guard_profile_update() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.guard_settlement_update() TO authenticated, service_role;

-- ===== migrations/20261209220000_driver_role_enforcement.sql =====
-- Role enforcement for driver-only actions (Gemini modification prompt, 2026-12-09).
-- 1) Creating a trip requires a VERIFIED DRIVER, not just a verified student.
DROP POLICY IF EXISTS trips_insert_verified_creator ON public.trips;
CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND public.current_user_is_verified()
    AND EXISTS (
        SELECT 1
        FROM public.user_profiles AS up
        WHERE up.user_id = public.current_auth_user_id()
          AND up.driver_status = 'verified'
    )
);

-- 2) Commute intents: driver modes are silently clamped to rider_split for
--    anyone who is not a verified driver (mirrors the column-guard style).
CREATE OR REPLACE FUNCTION public.clamp_intent_mode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.mode_preference IN ('driver_carpool', 'either') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.user_profiles AS up
            WHERE up.user_id = NEW.user_id
              AND up.driver_status = 'verified'
        ) THEN
            NEW.mode_preference := 'rider_split';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS commute_intents_clamp_mode ON public.commute_intents;
CREATE TRIGGER commute_intents_clamp_mode
BEFORE INSERT OR UPDATE ON public.commute_intents
FOR EACH ROW
EXECUTE FUNCTION public.clamp_intent_mode();

-- ===== migrations/20261209221500_fix_intent_clamp_column.sql =====
-- Corrective: the clamp function in 20261209220000 referenced a column name
-- that does not exist on commute_intents (the real column is preferred_mode),
-- which broke every intent insert. Replace the function with the correct one.
CREATE OR REPLACE FUNCTION public.clamp_intent_mode()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.preferred_mode IN ('driver_carpool', 'either') THEN
        IF NOT EXISTS (
            SELECT 1
            FROM public.user_profiles AS up
            WHERE up.user_id = NEW.user_id
              AND up.driver_status = 'verified'
        ) THEN
            NEW.preferred_mode := 'rider_split';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- ===== migrations/20261210010000_fix_trips_insert_rider_split.sql =====
-- Round 15 (2026-12-10, ~00:40 EET) — fix trips INSERT policy.
--
-- PROBLEM (proven live by SDK probe, 2026-12-10): migration
-- 20261209220000_driver_role_enforcement.sql made trips_insert_verified_creator
-- require driver_status='verified' for EVERY trip insert. But the only trip
-- insert in the whole app is a rider_split lobby created by any verified
-- student (src/app/matches/page.tsx startSplitLobby). Result: every
-- non-driver student who taps "start a split lobby" gets an RLS rejection
-- («معرفناش نفتح اللوبي دلوقتي»). The role test only checked that a rider
-- CANNOT insert a driver_carpool trip — it never checked that a rider CAN
-- insert a rider_split trip, so the regression went unnoticed.
--
-- FIX: rider_split stays open to any verified student; driver_carpool still
-- requires a verified driver. trip_mode is CHECK-constrained to exactly
-- ('driver_carpool', 'rider_split'), so the two branches are exhaustive.
--
-- *** NOT YET APPLIED *** — the AWS login session expired overnight
-- (2026-12-10) and `aws amplifygen3 db query` cannot run until Taha
-- re-authenticates (`aws login --profile remy`). DO NOT mark this applied
-- until someone runs it and re-runs the R15 SDK probe
-- (~/workspace/fareshare-build/r15-trip-insert-probe.mjs) showing:
--   RIDER rider_split insert: SUCCEEDED
--   RIDER driver_carpool insert: BLOCKED (role-test.mjs already covers this)
--   ADMIN driver_carpool insert: SUCCEEDED

DROP POLICY IF EXISTS trips_insert_verified_creator ON public.trips;

CREATE POLICY trips_insert_verified_creator
ON public.trips
FOR INSERT
WITH CHECK (
    creator_id = public.current_auth_user_id()
    AND public.current_user_is_verified()
    AND (
        trip_mode = 'rider_split'
        OR (
            trip_mode = 'driver_carpool'
            AND EXISTS (
                SELECT 1
                FROM public.user_profiles AS up
                WHERE up.user_id = public.current_auth_user_id()
                  AND up.driver_status = 'verified'
            )
        )
    )
);

-- ===== migrations/20261210033000_fix_r18_gender_participants_reserve.sql =====
-- Round 18 (2026-12-10): fix gender matching, participant inserts, reserve hardening.
-- All three items were live-proven by SDK probes in R18 before this migration:
--  1. find_matching_trips compared gender_policy ('any'|'female_only'|'male_only')
--     directly to user_profiles.gender ('male'|'female'|'unspecified'), so a
--     'female_only'/'male_only' trip or intent could NEVER match anyone — the
--     "ستات بس / رجالة بس" option in /commute/new silently did nothing.
--  2. trip_participants has NO insert policy (only select + update), so the
--     split_host row that startSplitLobby() inserts directly was RLS-denied:
--     "ابدأ لوبي تقسيم جديد" failed for every rider since launch, leaving an
--     orphaned trip behind. The driver_carpool offer flow (R17) never inserted
--     a driver row either, so a driver could not read/send lobby chat and had
--     no ownParticipant in /meetup (RLS chat policies require a participant row).
--  3. reserve_trip_seat (SECURITY DEFINER) never re-checked gender policy,
--     blocks, or intent ownership, so a direct RPC call could bypass the
--     find_matching_trips filters (e.g. join a "ستات بس" trip as a man, or
--     join despite a block in either direction).

-- ---------------------------------------------------------------------------
-- 1. find_matching_trips: compare gender_policy against the matching gender
--    value explicitly. 'unspecified' matches nothing restricted.
--    (Function body reproduced verbatim from the init migration + the
--    SECURITY DEFINER / search_path alters in 20261209180000 and
--    20261209203000; only the two gender conditions change.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.find_matching_trips(p_intent_id UUID)
RETURNS TABLE (
    trip_id UUID,
    score NUMERIC,
    seats_available INT,
    departure_window_start TIMESTAMPTZ,
    price_per_seat_egp NUMERIC,
    destination_label TEXT,
    trip_mode TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $function$
DECLARE
    v_caller_id TEXT := public.current_auth_user_id();
    v_intent public.commute_intents%ROWTYPE;
    v_caller_gender public.user_profiles.gender%TYPE;
    v_caller_faculty public.user_profiles.faculty%TYPE;
BEGIN
    SELECT ci.*
    INTO v_intent
    FROM public.commute_intents AS ci
    WHERE ci.id = p_intent_id
      AND ci.user_id = v_caller_id
      AND ci.status = 'searching';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Commute intent not found, not owned by the caller, or not searching';
    END IF;

    SELECT up.gender, up.faculty
    INTO v_caller_gender, v_caller_faculty
    FROM public.user_profiles AS up
    WHERE up.user_id = v_caller_id;

    RETURN QUERY
    WITH eligible AS (
        SELECT
            t.id AS matched_trip_id,
            t.seats_available AS matched_seats_available,
            t.departure_window_start AS matched_departure_window_start,
            t.price_per_seat_egp AS matched_price_per_seat_egp,
            t.destination_label AS matched_destination_label,
            t.trip_mode AS matched_trip_mode,
            LEAST(
                ST_Distance(t.destination_point, v_intent.destination_point),
                COALESCE(
                    CASE
                        WHEN t.route_polyline IS NOT NULL THEN
                            ST_Distance(t.route_polyline, v_intent.destination_point)
                    END,
                    ST_Distance(t.destination_point, v_intent.destination_point)
                )
            )::NUMERIC AS distance_m,
            (
                ABS(
                    EXTRACT(
                        EPOCH FROM (
                            t.departure_window_start - v_intent.departure_window_start
                        )
                    )
                ) / 60.0
            )::NUMERIC AS start_difference_minutes,
            creator.rating_avg AS creator_rating_avg,
            creator.faculty AS creator_faculty
        FROM public.trips AS t
        LEFT JOIN public.user_profiles AS creator
            ON creator.user_id = t.creator_id
        WHERE t.campus_id = v_intent.campus_id
          AND t.status = 'matching'
          AND t.seats_available >= v_intent.seats_needed
          AND t.departure_window_start <= v_intent.departure_window_end
          AND t.departure_window_end >= v_intent.departure_window_start
          AND (
              v_intent.preferred_mode = 'either'
              OR t.trip_mode = v_intent.preferred_mode
          )
          AND (
              t.gender_policy = 'any'
              OR (t.gender_policy = 'female_only' AND v_caller_gender = 'female')
              OR (t.gender_policy = 'male_only' AND v_caller_gender = 'male')
          )
          AND (
              v_intent.gender_policy = 'any'
              OR (v_intent.gender_policy = 'female_only' AND creator.gender = 'female')
              OR (v_intent.gender_policy = 'male_only' AND creator.gender = 'male')
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.user_blocks AS b
              WHERE (
                  b.blocker_id = v_caller_id
                  AND b.blocked_id = t.creator_id
              )
              OR (
                  b.blocker_id = t.creator_id
                  AND b.blocked_id = v_caller_id
              )
          )
          AND (
              ST_DWithin(
                  t.destination_point,
                  v_intent.destination_point,
                  2500
              )
              OR (
                  t.route_polyline IS NOT NULL
                  AND ST_DWithin(
                      t.route_polyline,
                      v_intent.destination_point,
                      1500
                  )
              )
          )
    ),
    scored AS (
        SELECT
            e.*,
            (
                0.45 * (1 - LEAST(e.distance_m / 2500, 1))
                + 0.30 * (
                    1 - LEAST(e.start_difference_minutes / 120, 1)
                )
                + 0.15 * (
                    COALESCE(e.creator_rating_avg, 0)::NUMERIC / 5
                )
                + 0.10 * (
                    CASE
                        WHEN e.creator_faculty = v_caller_faculty THEN 1
                    ELSE 0
                    END
                )
            )::NUMERIC AS match_score
        FROM eligible AS e
    )
    SELECT
        s.matched_trip_id,
        s.match_score,
        s.matched_seats_available::INT,
        s.matched_departure_window_start,
        s.matched_price_per_seat_egp::NUMERIC,
        s.matched_destination_label::TEXT,
        s.matched_trip_mode::TEXT
    FROM scored AS s
    ORDER BY s.match_score DESC
    LIMIT 20;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. reserve_trip_seat: enforce the same rules the matcher enforces, so a
--    direct RPC call cannot bypass them. New checks, before any write:
--    (a) the caller may not reserve a seat on their own trip;
--    (b) the trip's gender_policy must admit the caller's gender;
--    (c) no user_blocks row may exist between caller and trip creator;
--    (d) p_intent_id, when given, must belong to the caller, and the intent's
--        gender_policy must admit the trip creator's gender.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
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

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching' THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;

  IF v_trip.seats_available < p_seats THEN
    RAISE EXCEPTION 'Insufficient seats available';
  END IF;

  -- (a) The creator already travels on their own trip; reserving a rider
  -- seat on it would create a bogus self-payment row in the summary.
  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- (b) Gender policy of the trip must admit the caller.
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- (c) A block in either direction bars the reservation.
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = v_user_id AND b.blocked_id = v_trip.creator_id)
       OR (b.blocker_id = v_trip.creator_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  -- (d) The intent, when given, must be the caller's own, and its gender
  -- policy must admit the trip creator.
  IF p_intent_id IS NOT NULL THEN
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id;
    IF NOT FOUND OR v_intent.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Commute intent not owned by the caller';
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

  INSERT INTO public.trip_participants (trip_id, user_id, intent_id, role, seats_reserved, dropoff_label, status)
  VALUES (p_trip_id, v_user_id, p_intent_id, 'rider', p_seats, p_dropoff_label, 'confirmed')
  RETURNING * INTO v_participant;

  IF p_intent_id IS NOT NULL THEN
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. trip_participants: the missing INSERT policy. Only the trip creator may
--    insert their own participant row (split_host for rider_split, driver
--    for driver_carpool — both flows create the row right after the trip).
--    Riders still join exclusively through reserve_trip_seat (SECURITY
--    DEFINER), so no wider insert surface is opened.
--    Table-level INSERT is already granted to authenticated/anon (init
--    migration); only the RLS policy was missing.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS trip_participants_insert_creator_own ON public.trip_participants;
CREATE POLICY trip_participants_insert_creator_own
ON public.trip_participants
FOR INSERT
WITH CHECK (
  user_id = public.current_auth_user_id()
  AND EXISTS (
    SELECT 1 FROM public.trips t
    WHERE t.id = trip_participants.trip_id
      AND t.creator_id = public.current_auth_user_id()
  )
);

-- ===== migrations/20261210050000_track_share_token_rpc.sql =====
-- Round 19 (2026-12-10): public track links broke for anonymous visitors
-- once a trip left 'matching' — the anon trips SELECT policy only allows
-- status = 'matching', so /trips/track/[token] showed "اللينك مش صالح"
-- exactly when tracking matters most (locked / boarding / in_progress /
-- completed). Proven live in R19: anon read of a cancelled trip by its
-- share_token returned 0 rows.
--
-- A SECURITY DEFINER function keyed on the 128-bit share_token is the safe
-- fix: anon can only ever read ONE trip, and only by knowing its exact
-- token (gen_random_bytes(16) hex — not guessable). It returns only the
-- columns the track page displays — no creator/rider ids, no pricing, no
-- gender policy. The anon matching-trips policy is INTENTIONALLY kept:
-- public browsing of open trips is a promised feature (landing "شوف
-- الرحلات الأول"); deleting it would break the guest home list.
CREATE OR REPLACE FUNCTION public.get_trip_by_share_token(p_token text)
RETURNS TABLE (
  id uuid,
  destination_label text,
  status text,
  departure_window_start timestamptz,
  departure_window_end timestamptz,
  meetup_point_id uuid
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    t.id,
    t.destination_label,
    t.status,
    t.departure_window_start,
    t.departure_window_end,
    t.meetup_point_id
  FROM public.trips t
  WHERE t.share_token = p_token;
$$;

GRANT EXECUTE ON FUNCTION public.get_trip_by_share_token(text) TO anon, authenticated;

-- ===== migrations/20261210060000_cancel_reservation_rpc.sql =====
-- Round 20 (2026-12-10): rider leave-trip RPC.
--
-- Until this round there was NO way for a rider to leave a trip: a rider
-- who changed plans kept their seat forever (reserve_trip_seat decrements
-- seats_available and nothing restores it). A rider cannot restore the
-- seats themselves — trips_update_creator is creator-only — so leaving
-- needs a SECURITY DEFINER function, same pattern as reserve_trip_seat.
--
-- Behaviour:
--   * Only while the trip is 'matching' or 'locked' (before boarding).
--   * Only the rider's own active reservation (confirmed / arrived_meetup);
--     the trip creator cannot "leave" — they cancel the trip from the lobby.
--   * Sets the participant row to 'cancelled' + cancelled_at (both columns
--     already exist in the schema; meetup/lobby treat them as inactive).
--   * While the trip is still 'matching', the reserved seats go back to
--     seats_available (capped at total_seats). While 'locked', booking is
--     already closed, so the count is left alone.
--   * The linked commute intent goes back to 'searching' so the rider can
--     match again — but ONLY if they have no other 'searching' intent, or
--     the partial unique index idx_one_active_intent_per_user would break.
CREATE OR REPLACE FUNCTION public.cancel_trip_reservation(p_trip_id UUID)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
DECLARE
    v_user_id TEXT := public.current_auth_user_id();
    v_trip public.trips;
    v_participant public.trip_participants;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized';
    END IF;

    SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Trip not found';
    END IF;

    IF v_trip.status NOT IN ('matching', 'locked') THEN
        RAISE EXCEPTION 'Trip can no longer be left';
    END IF;

    IF v_trip.creator_id = v_user_id THEN
        RAISE EXCEPTION 'Trip creator cannot leave; cancel the trip instead';
    END IF;

    SELECT * INTO v_participant
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id = v_user_id
      AND status IN ('confirmed', 'arrived_meetup')
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No active reservation found';
    END IF;

    UPDATE public.trip_participants
    SET status = 'cancelled',
        cancelled_at = NOW()
    WHERE id = v_participant.id;

    IF v_trip.status = 'matching' THEN
        UPDATE public.trips
        SET seats_available = LEAST(total_seats, seats_available + v_participant.seats_reserved),
            updated_at = NOW()
        WHERE id = p_trip_id;
    END IF;

    IF v_participant.intent_id IS NOT NULL THEN
        UPDATE public.commute_intents
        SET status = 'searching'
        WHERE id = v_participant.intent_id
          AND user_id = v_user_id
          AND status = 'matched'
          AND NOT EXISTS (
              SELECT 1 FROM public.commute_intents AS other
              WHERE other.user_id = v_user_id
                AND other.status = 'searching'
                AND other.id <> v_participant.intent_id
          );
    END IF;

    SELECT * INTO v_participant
    FROM public.trip_participants
    WHERE id = v_participant.id;

    RETURN v_participant;
END;
$function$;

ALTER FUNCTION public.cancel_trip_reservation(UUID)
  SET search_path = public, extensions;

GRANT EXECUTE ON FUNCTION public.cancel_trip_reservation(UUID)
  TO authenticated, service_role;

-- ===== migrations/20261210061500_reserve_reactivate_cancelled.sql =====
-- Round 20 follow-up (found by the R20 SDK probe, 17/20): re-joining after
-- leaving was impossible. trip_participants has UNIQUE (trip_id, user_id)
-- and the leave RPC (20261210060000) keeps the row as 'cancelled', so
-- reserve_trip_seat's plain INSERT hit the unique constraint ("the write
-- was refused") and the rider could never re-book the same trip — even
-- though the leave RPC had just re-opened their intent for matching.
--
-- Fix: reserve reactivates a 'cancelled' row (back to 'confirmed', fresh
-- seats/intent, boarding fields cleared) instead of inserting; an
-- already-active row now raises a clean 'Already reserved' instead of a
-- raw constraint error. Everything else in the R18 version (gender /
-- block / intent checks) is unchanged.
--
-- NOTE: this lives in its own file because 20261210060000 was already
-- applied by the first R20 deploy — an applied migration file must never
-- be edited; the backend may skip (or reject) a changed file.
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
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

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
    RAISE EXCEPTION 'Account not verified or temporarily restricted';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND OR v_trip.status <> 'matching' THEN
    RAISE EXCEPTION 'Trip is no longer accepting riders';
  END IF;

  IF v_trip.seats_available < p_seats THEN
    RAISE EXCEPTION 'Insufficient seats available';
  END IF;

  -- (a) The creator already travels on their own trip; reserving a rider
  -- seat on it would create a bogus self-payment row in the summary.
  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- (b) Gender policy of the trip must admit the caller.
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- (c) A block in either direction bars the reservation.
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = v_user_id AND b.blocked_id = v_trip.creator_id)
       OR (b.blocker_id = v_trip.creator_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  -- (d) The intent, when given, must be the caller's own, and its gender
  -- policy must admit the trip creator.
  IF p_intent_id IS NOT NULL THEN
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id;
    IF NOT FOUND OR v_intent.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Commute intent not owned by the caller';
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

  -- Round 20: a rider who left keeps a 'cancelled' participant row (UNIQUE
  -- trip_id+user_id), so a plain INSERT can never re-book them. Reactivate
  -- that row instead; an already-active row is a clean error, not a raw
  -- constraint violation.
  SELECT * INTO v_participant FROM public.trip_participants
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
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$function$;

ALTER FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT)
  SET search_path = public, extensions;

-- ===== migrations/20261210065000_r21_blocks_backfill_matching_reads.sql =====
-- Round 21 (2026-12-10): three live-proven / backlog items.
--
-- 1. list_my_blocks() (backlog #2 gap, open since R14): the profile
--    «المستخدمون المحظورون» list resolved names only through the
--    trip_participants embedded join, so a blocked driver_carpool creator
--    with no surviving shared trip showed as «مستخدم محظور» with no name.
--    A SECURITY DEFINER function keyed on the caller's own blocks is the
--    safe fix: it returns ONLY the caller's rows (blocker_id =
--    current_auth_user_id()) and only display columns (blocked_id,
--    full_name, created_at) — no cross-user data beyond a name the caller
--    already blocked. current_auth_user_id() reads the session/JWT, which
--    SECURITY DEFINER does not change; only the executed privileges change.
--
-- 2. university_email backfill (backlog #3): 2 of 5 profiles have NULL
--    university_email (both throwaway review accounts). Fill from the
--    Better Auth user row. ILIKE (case-insensitive) per the R21 Gemini
--    review, and a NOT EXISTS guard so a pre-existing identical email can
--    never raise a UNIQUE violation and fail the migration.
--
-- 3. trips_select_authenticated_matching (P1, live-proven in R21): an
--    authenticated-but-unverified student saw ZERO matching trips on /home
--    (direct SELECT), while a signed-out guest saw them — the anon policy
--    allows status='matching' but the only authenticated policy required
--    student_status='verified'. Signed-in pending students therefore saw a
--    worse home page than guests. This policy restores parity: authenticated
--    users may read status='matching' trips, exactly what anon already
--    sees — no new exposure. Booking stays gated: reserve_trip_seat still
--    raises 'Account not verified', and trip inserts still require a
--    verified profile (trips_insert_verified_creator).
CREATE OR REPLACE FUNCTION public.list_my_blocks()
RETURNS TABLE (
  blocked_id text,
  full_name text,
  created_at timestamptz
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT
    b.blocked_id,
    up.full_name,
    b.created_at
  FROM public.user_blocks b
  LEFT JOIN public.user_profiles up ON up.user_id = b.blocked_id
  WHERE b.blocker_id = public.current_auth_user_id()
  ORDER BY b.created_at DESC;
$$;

GRANT EXECUTE ON FUNCTION public.list_my_blocks() TO authenticated;

UPDATE public.user_profiles p
SET university_email = lower(u.email)
FROM auth.users u
WHERE p.user_id = u.id::text
  AND p.university_email IS NULL
  AND u.email ILIKE '%@hu.edu.eg'
  AND NOT EXISTS (
    SELECT 1
    FROM public.user_profiles p2
    WHERE p2.university_email IS NOT NULL
      AND lower(p2.university_email) = lower(u.email)
  );

DROP POLICY IF EXISTS trips_select_authenticated_matching ON public.trips;
CREATE POLICY trips_select_authenticated_matching
ON public.trips
FOR SELECT
TO authenticated
USING (status = 'matching');

-- ===== migrations/20261210073000_home_blocked_user_ids.sql =====
-- 2026-12-10 ~07:30 EET — Dash — PR item "/home hides trips from blocked users"
-- RLS hides the reverse direction from the client, so a SECURITY DEFINER function
-- is needed. It returns ONLY user ids (no names, no user_blocks rows) for both
-- directions, mirroring the find_matching_trips exclusion. The client filters the
-- /home list by creator_id against this set.
CREATE OR REPLACE FUNCTION public.list_blocked_user_ids()
RETURNS TABLE (
  user_id text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT b.blocked_id
  FROM public.user_blocks b
  WHERE b.blocker_id = public.current_auth_user_id()
  UNION
  SELECT b.blocker_id
  FROM public.user_blocks b
  WHERE b.blocked_id = public.current_auth_user_id();
$$;

GRANT EXECUTE ON FUNCTION public.list_blocked_user_ids() TO authenticated;
-- ===== migrations/20261210080000_stale_trip_window_guards_settlements_uidx.sql =====
-- Stale 'matching' trips (departure_window_end in the past, with no expiry job)
-- could still be returned by find_matching_trips and booked via
-- reserve_trip_seat: /home already filters them client-side, but /matches did
-- not. The guards below exclude them from matching and reject late reservations.
--
-- settlements still has no unique constraint on (trip_id, payer_id, payee_id),
-- so the summary handlePaid pre-insert re-check cannot stop a two-tab/device
-- race. The conditional unique index below closes that race when existing data
-- permits it.

CREATE OR REPLACE FUNCTION public.find_matching_trips(p_intent_id UUID)
RETURNS TABLE (
    trip_id UUID,
    score NUMERIC,
    seats_available INT,
    departure_window_start TIMESTAMPTZ,
    price_per_seat_egp NUMERIC,
    destination_label TEXT,
    trip_mode TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $function$
DECLARE
    v_caller_id TEXT := public.current_auth_user_id();
    v_intent public.commute_intents%ROWTYPE;
    v_caller_gender public.user_profiles.gender%TYPE;
    v_caller_faculty public.user_profiles.faculty%TYPE;
BEGIN
    SELECT ci.*
    INTO v_intent
    FROM public.commute_intents AS ci
    WHERE ci.id = p_intent_id
      AND ci.user_id = v_caller_id
      AND ci.status = 'searching';

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Commute intent not found, not owned by the caller, or not searching';
    END IF;

    SELECT up.gender, up.faculty
    INTO v_caller_gender, v_caller_faculty
    FROM public.user_profiles AS up
    WHERE up.user_id = v_caller_id;

    RETURN QUERY
    WITH eligible AS (
        SELECT
            t.id AS matched_trip_id,
            t.seats_available AS matched_seats_available,
            t.departure_window_start AS matched_departure_window_start,
            t.price_per_seat_egp AS matched_price_per_seat_egp,
            t.destination_label AS matched_destination_label,
            t.trip_mode AS matched_trip_mode,
            LEAST(
                ST_Distance(t.destination_point, v_intent.destination_point),
                COALESCE(
                    CASE
                        WHEN t.route_polyline IS NOT NULL THEN
                            ST_Distance(t.route_polyline, v_intent.destination_point)
                    END,
                    ST_Distance(t.destination_point, v_intent.destination_point)
                )
            )::NUMERIC AS distance_m,
            (
                ABS(
                    EXTRACT(
                        EPOCH FROM (
                            t.departure_window_start - v_intent.departure_window_start
                        )
                    )
                ) / 60.0
            )::NUMERIC AS start_difference_minutes,
            creator.rating_avg AS creator_rating_avg,
            creator.faculty AS creator_faculty
        FROM public.trips AS t
        LEFT JOIN public.user_profiles AS creator
            ON creator.user_id = t.creator_id
        WHERE t.campus_id = v_intent.campus_id
          AND t.status = 'matching'
          AND t.seats_available >= v_intent.seats_needed
          AND t.departure_window_start <= v_intent.departure_window_end
          AND t.departure_window_end >= v_intent.departure_window_start
          AND t.departure_window_end >= NOW()
          AND (
              v_intent.preferred_mode = 'either'
              OR t.trip_mode = v_intent.preferred_mode
          )
          AND (
              t.gender_policy = 'any'
              OR (t.gender_policy = 'female_only' AND v_caller_gender = 'female')
              OR (t.gender_policy = 'male_only' AND v_caller_gender = 'male')
          )
          AND (
              v_intent.gender_policy = 'any'
              OR (v_intent.gender_policy = 'female_only' AND creator.gender = 'female')
              OR (v_intent.gender_policy = 'male_only' AND creator.gender = 'male')
          )
          AND NOT EXISTS (
              SELECT 1
              FROM public.user_blocks AS b
              WHERE (
                  b.blocker_id = v_caller_id
                  AND b.blocked_id = t.creator_id
              )
              OR (
                  b.blocker_id = t.creator_id
                  AND b.blocked_id = v_caller_id
              )
          )
          AND (
              ST_DWithin(
                  t.destination_point,
                  v_intent.destination_point,
                  2500
              )
              OR (
                  t.route_polyline IS NOT NULL
                  AND ST_DWithin(
                      t.route_polyline,
                      v_intent.destination_point,
                      1500
                  )
              )
          )
    ),
    scored AS (
        SELECT
            e.*,
            (
                0.45 * (1 - LEAST(e.distance_m / 2500, 1))
                + 0.30 * (
                    1 - LEAST(e.start_difference_minutes / 120, 1)
                )
                + 0.15 * (
                    COALESCE(e.creator_rating_avg, 0)::NUMERIC / 5
                )
                + 0.10 * (
                    CASE
                        WHEN e.creator_faculty = v_caller_faculty THEN 1
                    ELSE 0
                    END
                )
            )::NUMERIC AS match_score
        FROM eligible AS e
    )
    SELECT
        s.matched_trip_id,
        s.match_score,
        s.matched_seats_available::INT,
        s.matched_departure_window_start,
        s.matched_price_per_seat_egp::NUMERIC,
        s.matched_destination_label::TEXT,
        s.matched_trip_mode::TEXT
    FROM scored AS s
    ORDER BY s.match_score DESC
    LIMIT 20;
END;
$function$;

CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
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

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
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

  -- (a) The creator already travels on their own trip; reserving a rider
  -- seat on it would create a bogus self-payment row in the summary.
  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- (b) Gender policy of the trip must admit the caller.
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- (c) A block in either direction bars the reservation.
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = v_user_id AND b.blocked_id = v_trip.creator_id)
       OR (b.blocker_id = v_trip.creator_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  -- (d) The intent, when given, must be the caller's own, and its gender
  -- policy must admit the trip creator.
  IF p_intent_id IS NOT NULL THEN
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id;
    IF NOT FOUND OR v_intent.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Commute intent not owned by the caller';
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

  INSERT INTO public.trip_participants (trip_id, user_id, intent_id, role, seats_reserved, dropoff_label, status)
  VALUES (p_trip_id, v_user_id, p_intent_id, 'rider', p_seats, p_dropoff_label, 'confirmed')
  RETURNING * INTO v_participant;

  IF p_intent_id IS NOT NULL THEN
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$$;

-- Settlements: one row per (trip, payer, payee). The index is created only
-- when production holds no duplicate triple, so this migration can never
-- fail the deploy on pre-existing duplicates; if duplicates exist the
-- index is skipped and the app keeps working on the code-level re-check.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM (
      SELECT trip_id, payer_id, payee_id FROM public.settlements
      GROUP BY trip_id, payer_id, payee_id HAVING COUNT(*) > 1
    ) d
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS settlements_trip_payer_payee_uidx
      ON public.settlements (trip_id, payer_id, payee_id);
  END IF;
END $$;
-- ===== migrations/20261210090000_guard_allow_pending_review.sql =====
-- السبب: كان التريجر يعيد student_status وdriver_status إلى OLD بصمت، فيبطل تحديثات pending_review التي يجريها التطبيق عند رفع بطاقة الطالب أو مستند السائق؛ لذلك يسمح هذا الترحيل بالتحويلين المحددين فقط.
-- الأمان: pending_review لا تمنح أي صلاحية لأن فحوص الصلاحيات في RLS تشترط 'verified'، والحالة 'suspended' مستبعدة من الحالات المسموح التحويل منها فلا يمكن للمستخدم الموقوف الهروب من الإيقاف.
-- لا تُعدَّل ملفات الترحيل المطبقة أبدًا؛ لذلك يأتي هذا التغيير في ملف جديد بدلًا من تعديل 20261209210000_column_guards.sql.
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    IF (NEW.student_status = 'pending_review'
        AND OLD.student_status IN ('unverified', 'pending_review')) IS NOT TRUE THEN
      NEW.student_status := OLD.student_status;
    END IF;
    IF (NEW.driver_status = 'pending_review'
        AND OLD.driver_status IN ('none', 'rejected', 'pending_review')) IS NOT TRUE THEN
      NEW.driver_status := OLD.driver_status;
    END IF;
    NEW.role_flags := OLD.role_flags;
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
    NEW.no_show_count := OLD.no_show_count;
    NEW.restricted_until := OLD.restricted_until;
    NEW.phone_verified := OLD.phone_verified;
  END IF;
  RETURN NEW;
END;
$$;
-- ===== migrations/20261210100000_departure_rooms.sql =====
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

-- ===== migrations/20261210101500_departure_rooms_grants.sql =====
-- 2026-12-10 ~08:50 EET — Remy — Departure Rooms follow-up: table privileges.
-- Migration 20261210100000 created RLS policies but no GRANTs; PostgREST still
-- needs table-level privileges for the `authenticated` role (RLS policies gate
-- rows, they do not grant access). SECURITY DEFINER RPCs worked without them;
-- direct reads/inserts failed with "permission denied for table".
-- SELECT on all three tables (rows still gated by the RLS policies) and
-- INSERT on messages only (the chat insert policy checks membership, sender
-- and kind='user'). No UPDATE/DELETE: mutations go through the RPCs.
GRANT SELECT ON public.departure_rooms TO authenticated;
GRANT SELECT ON public.departure_room_members TO authenticated;
GRANT SELECT, INSERT ON public.departure_room_messages TO authenticated;

-- ===== migrations/20261210103000_departure_rooms_fix.sql =====
-- 2026-12-10 ~08:55 EET — Remy — Departure Rooms corrective migration.
-- Live probe (rooms-probe) proved two plpgsql bugs in 20261210100000:
-- (1) `SELECT <alias> INTO v_row` assigns field-by-field in plpgsql, so the
--     whole-row value was cast into the first field (id) -> 22P02
--     'invalid input syntax for type uuid: "(row literal)"' in leave_room,
--     join_or_create_room (already-in-room branch) and every other function
--     using the pattern. Fixed with SELECT * INTO.
-- (2) join_or_create_room's OUT parameter `room_id` collided with the
--     departure_room_members.room_id column ('column reference is ambiguous')
--     in the one unqualified count(*) subquery. Fixed by alias-qualifying it
--     (m.room_id). (A #variable_conflict directive was tried first and the
--     migrator's parser rejected it — 42601 at the '#'.)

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
  SELECT * INTO v_room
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

  -- Serialize per-user so two parallel joins can't double-create/join.
  PERFORM pg_advisory_xact_lock(hashtext(v_up.user_id));

  v_room := public.open_room_for_zone(v_up.campus_id, p_destination_label);

  IF v_room.id IS NOT NULL THEN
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

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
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
    WHERE m.room_id = p_room_id ORDER BY m.joined_at ASC LIMIT 1;
    UPDATE public.departure_rooms SET admin_user_id = v_next.user_id WHERE id = p_room_id;
    UPDATE public.departure_room_members SET role = 'admin'
    WHERE room_id = p_room_id AND user_id = v_next.user_id;
    INSERT INTO public.departure_room_messages (room_id, sender_id, kind, body)
    VALUES (p_room_id, v_next.user_id, 'system', 'انتقلت إدارة الغرفة لأقدم عضو');
  END IF;
END;
$$;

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

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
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

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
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

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id;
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

-- ===== migrations/20261210110000_guard_allow_pending_review_from_rejected.sql =====
-- السبب: كان التريجر يعيد student_status وdriver_status إلى OLD بصمت، فيبطل تحديثات pending_review التي يجريها التطبيق عند رفع بطاقة الطالب أو مستند السائق؛ لذلك يسمح هذا الترحيل بالتحويلين المحددين فقط.
-- الأمان: pending_review لا تمنح أي صلاحية لأن فحوص الصلاحيات في RLS تشترط 'verified'، والحالة 'suspended' مستبعدة من الحالات المسموح التحويل منها فلا يمكن للمستخدم الموقوف الهروب من الإيقاف.
-- لا تُعدَّل ملفات الترحيل المطبقة أبدًا؛ لذلك يأتي هذا التغيير في ملف جديد بدلًا من تعديل 20261209210000_column_guards.sql.
-- يضيف هذا الملف 'rejected' كحالة مصدر لـ student_status حتى يتمكن الطالب المرفوض من إعادة التقديم؛ يضبط تحويل الرفض الإداري في review() الحالة إلى 'rejected'، وبدون ذلك سيبطل التريجر تحويل إعادة الرفع بصمت — الفخ نفسه في PR #5.
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    IF (NEW.student_status = 'pending_review'
        AND OLD.student_status IN ('unverified', 'pending_review', 'rejected')) IS NOT TRUE THEN
      NEW.student_status := OLD.student_status;
    END IF;
    IF (NEW.driver_status = 'pending_review'
        AND OLD.driver_status IN ('none', 'rejected', 'pending_review')) IS NOT TRUE THEN
      NEW.driver_status := OLD.driver_status;
    END IF;
    NEW.role_flags := OLD.role_flags;
    NEW.rating_avg := OLD.rating_avg;
    NEW.rating_count := OLD.rating_count;
    NEW.no_show_count := OLD.no_show_count;
    NEW.restricted_until := OLD.restricted_until;
    NEW.phone_verified := OLD.phone_verified;
  END IF;
  RETURN NEW;
END;
$$;

-- ===== migrations/20261210110000_verification_one_pending.sql =====
-- 2026-12-10 ~09:55 EET — Remy — Taha's rule: «كل شخص يقدر يبعت طلب واحد
-- مش اكثر من طلب لتوثيق الحساب وبعدين لما ارفضه ممكن يعمل طلب ثاني».
-- One ACTIVE (pending) verification submission per user per document type.
-- The moment the admin rejects (or approves) a submission its status leaves
-- 'pending', so the partial index frees the user to submit a fresh request.
-- Driver applications use two document types (driver_license +
-- vehicle_registration); each gets its own single pending slot.
-- Pre-check 2026-12-10: production held 0 pending rows (5 approved,
-- 1 rejected), so the index builds without a cleanup pass.
CREATE UNIQUE INDEX IF NOT EXISTS verification_submissions_one_pending_per_type
  ON public.verification_submissions (user_id, submission_type)
  WHERE status = 'pending';

-- ===== migrations/20261210111500_add_obour_zone.sql =====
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

-- ===== migrations/20261210120000_add_rejected_to_student_status_check.sql =====
-- السبب: بعد دمج PR #17، دالة review() عند رفض بطاقة طالب تضبط student_status='rejected'،
-- لكن CHECK العمود في migration التأسيس يسمح فقط بـ ('unverified','pending_review','verified','suspended')
-- فكل رفض من الأدمن لبطاقة طالب كان سيرمي خطأ CHECK وقت التشغيل ويفشل الرفض نفسه.
-- لا تُعدَّل ملفات الترحيل المطبقة أبدًا؛ لذلك يأتي هذا التغيير في ملف جديد بدلًا من تعديل التأسيس
-- أو migration رقم 20261210110000 (التي تعدّل التريجر فقط ولا تمس الـCHECK).
-- الأمان: القائمة الجديدة مجموعة فوقية للقائمة القديمة، فلا صف موجود يمكن أن يخالفها؛
-- و'rejected' لا تمنح أي صلاحية لأن فحوص RLS تشترط 'verified'.
-- ملحوظة: CHECK عمود driver_status يسمح بـ 'rejected' أصلًا (migration التأسيس سطر 42)، فلا حاجة لتعديله.
ALTER TABLE public.user_profiles
  DROP CONSTRAINT user_profiles_student_status_check;

ALTER TABLE public.user_profiles
  ADD CONSTRAINT user_profiles_student_status_check
  CHECK (student_status IN ('unverified', 'pending_review', 'verified', 'rejected', 'suspended'));

-- ===== migrations/20261210124500_one_car_per_driver.sql =====
-- Taha's rule (2026-12-10): «مفيش عربياتي هي عربية واحده» — one car per
-- driver, everywhere. This migration enforces it in the database and
-- closes two holes found while auditing the vehicle flow:
--   1. Nothing in the app ever set vehicles.verification_status to
--      'verified' (admin approval only flipped driver_status), so a real
--      driver's car stayed 'pending' forever and the driver-offer flow
--      (which requires a verified vehicle) could never be used.
--   2. vehicles had no column guard: a driver could INSERT or UPDATE
--      their own car straight to verification_status='verified'.
-- Now: one row per driver (unique index), the guard forces new cars to
-- 'pending' (or 'verified' when the registration document was already
-- approved, so upload order doesn't matter), identity edits send a
-- verified car back to 'pending' for re-review, and only an admin (or
-- SQL, where current_auth_user_id() is NULL) can set the status.
-- is_default stays as a column (always TRUE now) to avoid breaking any
-- in-flight client that still selects it.

-- 1) Dedupe existing multi-car drivers: keep the default-then-newest
--    car, repoint its trips so history survives, delete the rest.
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY driver_id
      ORDER BY is_default DESC, created_at DESC
    ) AS rn,
    FIRST_VALUE(id) OVER (
      PARTITION BY driver_id
      ORDER BY is_default DESC, created_at DESC
    ) AS keep_id
  FROM public.vehicles
)
UPDATE public.trips t
SET vehicle_id = r.keep_id
FROM ranked r
WHERE t.vehicle_id = r.id AND r.rn > 1;

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY driver_id
      ORDER BY is_default DESC, created_at DESC
    ) AS rn
  FROM public.vehicles
)
DELETE FROM public.vehicles v
USING ranked r
WHERE v.id = r.id AND r.rn > 1;

-- 2) One car per driver, enforced.
CREATE UNIQUE INDEX vehicles_one_per_driver
  ON public.vehicles (driver_id);

-- 3) Backfill: cars whose registration document is already approved are
--    verified (they were stuck at 'pending' by hole #1 above).
UPDATE public.vehicles v
SET verification_status = 'verified'
WHERE v.verification_status = 'pending'
  AND EXISTS (
    SELECT 1
    FROM public.verification_submissions s
    WHERE s.user_id = v.driver_id
      AND s.submission_type = 'vehicle_registration'
      AND s.status = 'approved'
  );

-- 4) Column guard for vehicle writes.
CREATE OR REPLACE FUNCTION public.guard_vehicle_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;

  NEW.is_default := TRUE;

  IF TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1
      FROM public.verification_submissions s
      WHERE s.user_id = NEW.driver_id
        AND s.submission_type = 'vehicle_registration'
        AND s.status = 'approved'
    ) THEN
      NEW.verification_status := 'verified';
    ELSE
      NEW.verification_status := 'pending';
    END IF;
  ELSE
    -- Editing the car's identity after verification sends it back for
    -- re-review (driver re-uploads the registration, admin approves).
    -- Any other status change attempt by the owner is reverted.
    IF NEW.make IS DISTINCT FROM OLD.make
       OR NEW.model IS DISTINCT FROM OLD.model
       OR NEW.model_year IS DISTINCT FROM OLD.model_year
       OR NEW.color IS DISTINCT FROM OLD.color
       OR NEW.plate_number IS DISTINCT FROM OLD.plate_number THEN
      NEW.verification_status := 'pending';
    ELSE
      NEW.verification_status := OLD.verification_status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER vehicles_guard_write
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_vehicle_write();

GRANT EXECUTE ON FUNCTION public.guard_vehicle_write()
  TO authenticated, service_role;

-- 5) Admin can see and verify the car while reviewing documents (the
--    own-row policies alone blocked the admin approve hook).
CREATE POLICY vehicles_select_admin
ON public.vehicles
FOR SELECT
USING (public.current_user_is_admin());

CREATE POLICY vehicles_update_admin
ON public.vehicles
FOR UPDATE
USING (public.current_user_is_admin())
WITH CHECK (public.current_user_is_admin());

-- ===== migrations/20261210133000_trip_members_rpc.sql =====
-- 2026-12-10 ~13:35 EET — Remy — trip members RPC.
-- Taha: tapping a trip on the sonar must show the members (with their
-- photos/avatars) before joining. user_profiles SELECT is own-row-or-admin,
-- so embedded profile joins return null for other members and everyone
-- rendered as a generic «راكب». This SECURITY DEFINER RPC returns ONLY the
-- display fields (name, faculty) for a trip's active participants to any
-- signed-in student — no phone/email/status leakage.

CREATE OR REPLACE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (
  user_id TEXT,
  full_name TEXT,
  faculty TEXT,
  role TEXT,
  seats_reserved INT,
  status TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    tp.user_id,
    up.full_name,
    up.faculty,
    tp.role,
    tp.seats_reserved,
    tp.status
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND public.current_auth_user_id() IS NOT NULL
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;

-- ===== migrations/20261210135000_meetup_points_arabic.sql =====
-- 2026-12-10 ~13:48 EET — Remy — meetup points, Arabic only (Taha's list).
-- «نقاط الالتقاء بالعربي بس اكتبهم وهما: الكافتيريا، بوابة 3، بوابة 1،
-- هندسة، صيدلة، بزنس، علاج»
-- Old English points are deactivated (existing trips keep their FK);
-- pickers filter is_active. Locations reuse the campus centre point —
-- these are named gathering spots inside the university, not map pins.

UPDATE public.campus_meetup_points
SET is_active = FALSE
WHERE campus_id = (
  SELECT c.id FROM public.campuses AS c WHERE c.slug = 'heliopolis-university'
);

INSERT INTO public.campus_meetup_points (campus_id, name, landmark_hint, location)
SELECT
  (SELECT c.id FROM public.campuses AS c WHERE c.slug = 'heliopolis-university'),
  v.name,
  '',
  ST_SetSRID(ST_MakePoint(31.3339, 30.1296), 4326)::geography
FROM (
  VALUES
    ('الكافتيريا'),
    ('بوابة 3'),
    ('بوابة 1'),
    ('هندسة'),
    ('صيدلة'),
    ('بزنس'),
    ('علاج')
) AS v(name)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.campus_meetup_points p
  WHERE p.name = v.name
    AND p.campus_id = (
      SELECT c.id FROM public.campuses AS c WHERE c.slug = 'heliopolis-university'
    )
);

-- ===== migrations/20261210135500_one_active_trip_per_person.sql =====
-- 2026-12-10 ~13:54 EET — Remy — one active trip per person (Taha).
-- «خلي كل شخص يقدر ينشأ رحلة واحده فعاله فقط»
-- A creator may have at most ONE trip in an active status
-- (matching/locked/boarding/in_progress). Enforced in the database so
-- every creation path (group create, driver offer) is covered.
-- Advisory lock per creator serializes concurrent inserts.

CREATE OR REPLACE FUNCTION public.guard_one_active_trip()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('one_active_trip:' || NEW.creator_id));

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

DROP TRIGGER IF EXISTS trips_one_active_per_creator ON public.trips;
CREATE TRIGGER trips_one_active_per_creator
  BEFORE INSERT ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_one_active_trip();

-- ===== migrations/20261210140000_gender_policy_matches_creator.sql =====
-- 2026-12-10 ~13:58 EET — Remy — gender policy must match the creator (Taha).
-- «متخليش اكاونت ذكر يعمل رحلة للبنات بس والعكس»
-- A male account cannot create a female_only trip/intent and vice versa.
-- Enforced on trips and commute_intents, insert and policy update.

CREATE OR REPLACE FUNCTION public.guard_gender_policy_matches_creator()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_creator_id TEXT;
  v_gender TEXT;
BEGIN
  IF TG_TABLE_NAME = 'trips' THEN
    v_creator_id := NEW.creator_id;
  ELSE
    v_creator_id := NEW.user_id;
  END IF;

  IF NEW.gender_policy = 'female_only' OR NEW.gender_policy = 'male_only' THEN
    SELECT gender INTO v_gender
    FROM public.user_profiles
    WHERE user_id = v_creator_id;

    IF NEW.gender_policy = 'female_only' AND v_gender IS DISTINCT FROM 'female' THEN
      RAISE EXCEPTION 'Gender policy does not match creator gender';
    END IF;
    IF NEW.gender_policy = 'male_only' AND v_gender IS DISTINCT FROM 'male' THEN
      RAISE EXCEPTION 'Gender policy does not match creator gender';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trips_gender_policy_guard ON public.trips;
CREATE TRIGGER trips_gender_policy_guard
  BEFORE INSERT OR UPDATE OF gender_policy ON public.trips
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_gender_policy_matches_creator();

DROP TRIGGER IF EXISTS intents_gender_policy_guard ON public.commute_intents;
CREATE TRIGGER intents_gender_policy_guard
  BEFORE INSERT OR UPDATE OF gender_policy ON public.commute_intents
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_gender_policy_matches_creator();

-- ===== migrations/20261210141500_phone_optional.sql =====
-- 2026-12-10 ~14:12 EET — Remy — phone no longer required (Taha).
-- «شيل الرقم مش لازم» — onboarding no longer asks for a phone number,
-- so phone_e164 must accept NULL (unique index keeps applying to
-- non-null values).

ALTER TABLE public.user_profiles
  ALTER COLUMN phone_e164 DROP NOT NULL;

-- ===== migrations/20261210143000_avatar_key.sql =====
-- 2026-12-10 ~14:30 EET — Remy — profile photos.
-- Taha: «خلي الناس تعرف تحط صورة بروفايل». avatar_key holds the S3 key
-- (avatars/{userId}/...); the guard trigger does not pin it, so owners can
-- update their own photo. get_trip_members now also returns avatar_key so
-- the sonar trip card + lobby can show real member photos.
ALTER TABLE public.user_profiles ADD COLUMN IF NOT EXISTS avatar_key TEXT;

DROP FUNCTION IF EXISTS public.get_trip_members(UUID);
CREATE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (
  user_id TEXT,
  full_name TEXT,
  faculty TEXT,
  role TEXT,
  seats_reserved INT,
  status TEXT,
  avatar_key TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    tp.user_id,
    up.full_name,
    up.faculty,
    tp.role,
    tp.seats_reserved,
    tp.status,
    up.avatar_key
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND public.current_auth_user_id() IS NOT NULL
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;

REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;

-- ===== migrations/20261210144500_reserve_reactivate_and_intent_status.sql =====
-- 2026-12-10 ~14:40 EET — Remy — reserve_trip_seat: restore cancelled-row
-- reactivation + intent status guard (Gemini-confirmed).
-- The 20261210080000 rewrite (stale-window guard) replaced the participant
-- block with a plain INSERT, losing 20261210061500's reactivation: leaving
-- keeps a 'cancelled' row and UNIQUE(trip_id, user_id) means a plain INSERT
-- can never re-book the same trip (leave -> rejoin was impossible again),
-- and double-reserve raised a raw unique violation instead of the clean
-- 'Already reserved a seat on this trip'. That version also never checked
-- commute_intents.status, so a matched/expired/cancelled intent could
-- reserve a seat on another trip. Both fixed here; everything else is the
-- 20261210080000 body verbatim.
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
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

  SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
  IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until IS NOT NULL AND v_profile.restricted_until > NOW()) THEN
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

  -- (a) The creator already travels on their own trip; reserving a rider
  -- seat on it would create a bogus self-payment row in the summary.
  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- (b) Gender policy of the trip must admit the caller.
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- (c) A block in either direction bars the reservation.
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = v_user_id AND b.blocked_id = v_trip.creator_id)
       OR (b.blocker_id = v_trip.creator_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  -- (d) The intent, when given, must be the caller's own, and its gender
  -- policy must admit the trip creator.
  IF p_intent_id IS NOT NULL THEN
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id;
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
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$$;

ALTER FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT) SET search_path = public, extensions;

-- ===== migrations/20261210145000_drop_graduation_year.sql =====
-- 2026-12-10 ~14:50 EET — Remy — Taha: «شيل سنة التخرج من التطبيق كله
-- ملهاش لازمة». UI/code references already removed; drop the column too.
ALTER TABLE public.user_profiles DROP COLUMN IF EXISTS graduation_year;

-- ===== migrations/20261210155500_split_rehab_madinaty.sql =====
-- 2026-12-10 ~15:55 EET — Remy — Taha: «خلي الرحاب لوحدها ومدينتي لوحدها».
-- Split the combined corridor into الرحاب (30.0561,31.4873) and مدينتي
-- (30.0917,31.63); old combined label kept mapping for existing rooms.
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

-- ===== migrations/20261210160000_leave_trip_transfer_admin.sql =====
-- 2026-12-10 ~16:00 EET — Remy — Taha: «خليها لو حد عمل الجروب وخرج اقرب
-- واحد دخل بعده يبقى الادمن». Creator leaving transfers admin (creator_id)
-- to the earliest-joined active member instead of killing the group.
-- trip_participants had no join timestamp; add created_at for ordering.

ALTER TABLE public.trip_participants
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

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
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.status NOT IN ('matching', 'locked') THEN
    RAISE EXCEPTION 'trip_not_open';
  END IF;

  SELECT full_name INTO v_name FROM public.user_profiles WHERE user_id = v_uid;

  IF v_trip.creator_id = v_uid THEN
    -- Earliest active member after the creator becomes the new admin.
    SELECT user_id INTO v_next
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show')
    ORDER BY created_at ASC, id ASC
    LIMIT 1;

    -- Creator's own participant row (if any) is cancelled.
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
        seats_available = LEAST(total_seats, seats_available + 1),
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

  -- Regular member leaving.
  UPDATE public.trip_participants
  SET status = 'cancelled', cancelled_at = now()
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status NOT IN ('cancelled', 'completed', 'no_show');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'not_a_member';
  END IF;
  UPDATE public.trips
  SET seats_available = LEAST(total_seats, seats_available + 1),
      updated_at = now()
  WHERE id = p_trip_id;
  INSERT INTO public.trip_messages (trip_id, sender_id, message_type, body)
  VALUES (p_trip_id, v_uid, 'system',
    COALESCE(v_name, 'عضو') || ' خرج من الجروب');
  RETURN 'left';
END;
$$;

GRANT EXECUTE ON FUNCTION public.leave_trip(UUID) TO authenticated;

-- ===== migrations/20261210174500_leave_trip_seat_restore.sql =====
-- 2026-12-10 ~16:00 EET — Remy — Taha: «خليها لو حد عمل الجروب وخرج اقرب
-- واحد دخل بعده يبقى الادمن». Creator leaving transfers admin (creator_id)
-- to the earliest-joined active member instead of killing the group.
-- trip_participants had no join timestamp; add created_at for ordering.
-- 2026-12-10 — Seat-restore fix: restore the leaver's actually occupied seats;
-- drivers and leavers with no active participant row restore 0.

ALTER TABLE public.trip_participants
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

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

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'trip_not_found';
  END IF;
  IF v_trip.status NOT IN ('matching', 'locked') THEN
    RAISE EXCEPTION 'trip_not_open';
  END IF;

  SELECT full_name INTO v_name FROM public.user_profiles WHERE user_id = v_uid;

  IF v_trip.creator_id = v_uid THEN
    -- Earliest active member after the creator becomes the new admin.
    SELECT user_id INTO v_next
    FROM public.trip_participants
    WHERE trip_id = p_trip_id
      AND user_id <> v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show')
    ORDER BY created_at ASC, id ASC
    LIMIT 1;

    -- Capture the creator's occupied seats before cancelling the row.
    SELECT role, seats_reserved
    INTO v_leaver_role, v_leaver_seats_reserved
    FROM public.trip_participants
    WHERE trip_id = p_trip_id AND user_id = v_uid
      AND status NOT IN ('cancelled', 'completed', 'no_show');

    IF FOUND AND v_leaver_role IS DISTINCT FROM 'driver' THEN
      v_restore_seats := v_leaver_seats_reserved;
    END IF;

    -- Creator's own participant row (if any) is cancelled.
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

  -- Regular member leaving.
  SELECT role, seats_reserved
  INTO v_leaver_role, v_leaver_seats_reserved
  FROM public.trip_participants
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status NOT IN ('cancelled', 'completed', 'no_show');

  IF FOUND AND v_leaver_role IS DISTINCT FROM 'driver' THEN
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

GRANT EXECUTE ON FUNCTION public.leave_trip(UUID) TO authenticated;

-- ===== migrations/20261210231300_reserve_require_profile_row.sql =====
-- 2026-12-10 ~23:13 EET — Dash — reserve_trip_seat: require a user_profiles
-- row (NULL-blind verification guard).
-- The 20261210144500 version's guard was:
--   SELECT * INTO v_profile FROM public.user_profiles WHERE user_id = v_user_id;
--   IF v_profile.student_status <> 'verified' OR (v_profile.restricted_until ...)
-- With NO profile row, SELECT ... INTO finds nothing, v_profile.student_status
-- is NULL, and NULL <> 'verified' evaluates to NULL, so the IF never raises:
-- a signed-in user who never finished onboarding could join any
-- gender_policy='any' matching trip (the lobby's handleJoinTrip has no profile
-- pre-check — its comment relies on this RPC to enforce verification — and the
-- lobby is link-openable; the /home gate blocks the hub but not a direct lobby
-- link). female_only/male_only trips were accidentally still protected because
-- a NULL gender IS DISTINCT FROM both. Fix: `IF NOT FOUND OR ...` (the same
-- NULL-safe shape as require_verified_student's `p_up IS NULL OR ...` in
-- 20261210100000). Everything else in the function is the 20261210144500 body
-- verbatim. No client change: all three callers already classify 'Account not
-- verified or temporarily restricted' into the existing verification message.
CREATE OR REPLACE FUNCTION public.reserve_trip_seat(
  p_trip_id UUID,
  p_seats INT DEFAULT 1,
  p_intent_id UUID DEFAULT NULL,
  p_dropoff_label TEXT DEFAULT NULL
)
RETURNS public.trip_participants
LANGUAGE plpgsql
SECURITY DEFINER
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

  -- (a) The creator already travels on their own trip; reserving a rider
  -- seat on it would create a bogus self-payment row in the summary.
  IF v_trip.creator_id = v_user_id THEN
    RAISE EXCEPTION 'Cannot reserve a seat on your own trip';
  END IF;

  -- (b) Gender policy of the trip must admit the caller.
  IF v_trip.gender_policy = 'female_only' AND v_profile.gender IS DISTINCT FROM 'female' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;
  IF v_trip.gender_policy = 'male_only' AND v_profile.gender IS DISTINCT FROM 'male' THEN
    RAISE EXCEPTION 'Trip is restricted by gender policy';
  END IF;

  -- (c) A block in either direction bars the reservation.
  IF EXISTS (
    SELECT 1 FROM public.user_blocks b
    WHERE (b.blocker_id = v_user_id AND b.blocked_id = v_trip.creator_id)
       OR (b.blocker_id = v_trip.creator_id AND b.blocked_id = v_user_id)
  ) THEN
    RAISE EXCEPTION 'Cannot join a trip with a blocked user';
  END IF;

  -- (d) The intent, when given, must be the caller's own, and its gender
  -- policy must admit the trip creator.
  IF p_intent_id IS NOT NULL THEN
    SELECT * INTO v_intent FROM public.commute_intents WHERE id = p_intent_id;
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
    UPDATE public.commute_intents SET status = 'matched' WHERE id = p_intent_id AND user_id = v_user_id;
  END IF;

  RETURN v_participant;
END;
$$;

ALTER FUNCTION public.reserve_trip_seat(UUID, INT, UUID, TEXT) SET search_path = public, extensions;

-- ===== migrations/20261211081000_enable_rls_campuses_meetup_points.sql =====
-- RLS was never enabled on campuses / campus_meetup_points (init enabled it
-- on the other 10 tables only), so the SELECT policies on them were inert
-- while the init DO-block grants SELECT/INSERT/UPDATE/DELETE on both tables
-- to anon + authenticated. Enabling RLS activates the existing policies
-- (anon reads active rows, authenticated reads any row) and denies all
-- writes via PostgREST (no INSERT/UPDATE/DELETE policy exists on either
-- table). Client only reads these tables; seed + migrations bypass RLS.
ALTER TABLE public.campuses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campus_meetup_points ENABLE ROW LEVEL SECURITY;

-- ===== migrations/20261211084000_departure_rooms_lifecycle_guards.sql =====
-- Departure Rooms lifecycle guards (2026-12-11, Remy).
--
-- Recorded in AGENT_STATE.md by the Supabase SQL audit (PR #144 round) and
-- re-verified against the installed bundle before this migration:
--
-- 1. Lazy expiry never happened: nothing ever set status='expired', so an
--    elapsed room kept status='open'; open_room_for_zone hid it via its
--    expires_at filter, and join_or_create_room's INSERT then violated the
--    departure_rooms_one_open_per_zone partial unique index -- once a zone's
--    first room elapsed, that zone could never get a new room again.
--    Fix: zone-scoped sweep inside join_or_create_room (scoped, not global,
--    so an elapsed room in another zone can still convert -- convert has no
--    expiry check by design, it is the productive exit).
-- 2. Parallel create race: the advisory lock was per-user only, so two
--    different users creating for the same zone collided on the index.
--    Fix: additional per-zone advisory xact lock (user -> zone order;
--    offer/convert take no advisory locks, so no lock cycle).
-- 3. post_driver_offer checked none of: room expiry, same campus, the
--    one-active-room-per-user rule, or the 6-member cap -- a driver could
--    offer into an elapsed/other-campus/full room or hold two rooms.
-- 4. convert_room_to_trip never re-checked that the offering driver is
--    still a room member.
-- Room-row FOR UPDATE locks serialize the cap/membership checks against
-- concurrent join/offer/convert. No client change (rooms UI not shipped
-- yet, zero callers in src); signatures and grants unchanged.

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
  SELECT * INTO v_room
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

  -- Serialize per-user so two parallel joins can't double-create/join.
  PERFORM pg_advisory_xact_lock(hashtext(v_up.user_id));
  -- Serialize per-zone too: two DIFFERENT users creating for the same zone
  -- in parallel would otherwise both see no room and collide on the
  -- one-open-per-zone partial unique index. (hashtext collisions only
  -- over-serialize; they can never corrupt.)
  PERFORM pg_advisory_xact_lock(hashtext(v_up.campus_id::text || ':' || p_destination_label));

  -- Lazy expiry, scoped to this zone: nothing ever flipped an elapsed room
  -- to 'expired', so its status stayed 'open', open_room_for_zone hid it
  -- (expires_at filter), and the INSERT below hit the partial unique index
  -- forever -- the zone could never get a new room. Sweep only this zone so
  -- an elapsed room elsewhere can still convert (convert has no expiry
  -- check by design).
  UPDATE public.departure_rooms
  SET status = 'expired'
  WHERE campus_id = v_up.campus_id
    AND destination_label = p_destination_label
    AND status = 'open'
    AND expires_at <= now();

  v_room := public.open_room_for_zone(v_up.campus_id, p_destination_label);

  IF v_room.id IS NOT NULL THEN
    -- Lock the room row so the cap check serializes against post_driver_offer.
    SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = v_room.id FOR UPDATE;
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

  SELECT * INTO v_room FROM public.departure_rooms r WHERE r.id = p_room_id FOR UPDATE;
  IF v_room.id IS NULL OR v_room.status <> 'open' OR v_room.expires_at <= now() THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  IF v_room.campus_id <> v_up.campus_id THEN
    RAISE EXCEPTION 'Room is not open';
  END IF;
  -- One active room per user (same rule join_or_create_room enforces): a
  -- driver already in a different open room cannot also join this one.
  IF EXISTS (
    SELECT 1 FROM public.departure_room_members m
    JOIN public.departure_rooms r ON r.id = m.room_id
    WHERE m.user_id = v_up.user_id AND m.room_id <> p_room_id
      AND r.status = 'open' AND r.expires_at > now()
  ) THEN
    RAISE EXCEPTION 'Already in another room';
  END IF;
  -- The 6-member cap applies to drivers joining too.
  IF NOT EXISTS (
    SELECT 1 FROM public.departure_room_members m
    WHERE m.room_id = p_room_id AND m.user_id = v_up.user_id
  ) AND (SELECT count(*) FROM public.departure_room_members m WHERE m.room_id = p_room_id) >= 6 THEN
    RAISE EXCEPTION 'Room is full';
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

  -- Same fixed corridor coordinates as /commute/new.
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
    -- Driver-carpool conversion: creator is the offering driver.
    SELECT * INTO v_offer FROM public.departure_room_messages msg
    WHERE msg.id = p_offer_message_id AND msg.room_id = p_room_id AND msg.kind = 'driver_offer';
    IF v_offer.id IS NULL THEN
      RAISE EXCEPTION 'Offer not found in this room';
    END IF;
    v_driver_id := v_offer.sender_id;
    -- The offering driver must still be in the room: accepting a stale offer
    -- from a driver who left would create a trip around an absent driver.
    IF NOT EXISTS (
      SELECT 1 FROM public.departure_room_members m
      WHERE m.room_id = p_room_id AND m.user_id = v_driver_id
    ) THEN
      RAISE EXCEPTION 'Offer driver is no longer in this room';
    END IF;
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

-- ===== migrations/20261211090500_google_auth_university_domain_guard.sql =====
-- Google auth (Taha, 2026-12-11): university email ONLY.
-- Google's hd=hu.edu.eg parameter is only an account-picker hint and the
-- app signs out a non-university session in /auth/callback + onboarding.
-- This is the database backstop: a profile can never be created (or moved)
-- onto a non-hu.edu.eg address, even by calling PostgREST directly.
-- Existing profiles are all @hu.edu.eg (verified before applying), and
-- updates that do not touch university_email are unaffected.

CREATE OR REPLACE FUNCTION public.guard_profile_university_email()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.university_email IS NULL
     OR lower(trim(NEW.university_email)) NOT LIKE '%@hu.edu.eg' THEN
    RAISE EXCEPTION 'university_email_domain_required'
      USING ERRCODE = '23514';
  END IF;
  NEW.university_email := lower(trim(NEW.university_email));
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS user_profiles_university_email_guard
  ON public.user_profiles;

CREATE TRIGGER user_profiles_university_email_guard
BEFORE INSERT OR UPDATE OF university_email ON public.user_profiles
FOR EACH ROW
EXECUTE FUNCTION public.guard_profile_university_email();

-- ===== migrations/20261211091000_list_my_payer_names_rpc.sql =====
-- 2026-12-11 ~09:10 EET — Dash — earnings payer names (PR #147 follow-up to PR #146).
-- /driver/earnings embeds user_profiles!settlements_payer_id_fkey(full_name),
-- but user_profiles_select_own_or_admin lets a non-admin driver read only his
-- own row, so the embed returns null for every other payer and the page falls
-- back to «مستخدم FareShare» for all of them (same class PR #146 proved for
-- the summary on PostgREST; the Round 14 "proven" claim was Amplify Data API).
-- A per-trip get_trip_members fan-out is rejected (N calls, and a payer who
-- left/cancelled is excluded by its status filter), so this dedicated no-arg
-- caller-scoped RPC returns DISTINCT (payer_id, full_name) for the caller's
-- own settlements only. Client merges it fail-soft over the embed.
-- Remy applies this migration to live Supabase at merge (PR #144 precedent).
CREATE OR REPLACE FUNCTION public.list_my_payer_names()
RETURNS TABLE (
  payer_id TEXT,
  full_name TEXT
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT DISTINCT
    s.payer_id,
    up.full_name
  FROM public.settlements s
  JOIN public.user_profiles up ON up.user_id = s.payer_id
  WHERE s.payee_id = public.current_auth_user_id()
    AND public.current_auth_user_id() IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.list_my_payer_names() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_payer_names() TO authenticated;
