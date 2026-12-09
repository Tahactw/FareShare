CREATE EXTENSION IF NOT EXISTS "postgis" WITH SCHEMA extensions CASCADE;
CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA extensions CASCADE;

CREATE OR REPLACE FUNCTION public.current_auth_user_id()
RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '');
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
  user_id TEXT PRIMARY KEY REFERENCES public."user"(id) ON DELETE CASCADE,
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
USING (owner_id = public.current_auth_user_id());

CREATE POLICY vehicles_insert_own
ON public.vehicles
FOR INSERT
WITH CHECK (owner_id = public.current_auth_user_id());

CREATE POLICY vehicles_update_own
ON public.vehicles
FOR UPDATE
USING (owner_id = public.current_auth_user_id())
WITH CHECK (owner_id = public.current_auth_user_id());

CREATE POLICY vehicles_delete_own
ON public.vehicles
FOR DELETE
USING (owner_id = public.current_auth_user_id());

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