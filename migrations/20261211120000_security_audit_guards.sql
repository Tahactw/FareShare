-- 2026-12-11 security audit (burn batch 1): column-level guards.
-- RLS is row-level; several INSERT/UPDATE policies let a signed-in user
-- write privileged columns on their own row. Worst case, proven live in a
-- rolled-back transaction: a brand-new account inserting its profile with
-- role_flags={student,admin} + driver_status='verified' kept both
-- (guard_profile_insert_activation only forced student_status), and
-- current_user_is_admin() returned true. Signup is open and email confirm
-- is off, so that was a full admin takeover + ID-document read.
-- Guards below are SECURITY INVOKER where an RPC path must bypass them:
-- inside a SECURITY DEFINER RPC current_user is the function owner
-- (postgres), while a direct PostgREST write runs as authenticated/anon.

-- ---------- 1. Profile insert: force every privileged column ----------
CREATE OR REPLACE FUNCTION public.guard_profile_insert_activation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_auth_email TEXT;
BEGIN
  IF NEW.user_id = public.current_auth_user_id()
     AND NOT public.current_user_is_admin() THEN
    -- Identity binding: the profile email must be the account email, so a
    -- fresh account cannot squat/impersonate another student's @hu.edu.eg.
    SELECT lower(trim(u.email)) INTO v_auth_email
    FROM auth.users u WHERE u.id::text = NEW.user_id;
    IF v_auth_email IS NOT NULL
       AND lower(trim(coalesce(NEW.university_email, ''))) <> v_auth_email THEN
      RAISE EXCEPTION 'university_email_must_match_account_email'
        USING ERRCODE = '23514';
    END IF;
    IF public.auth_user_is_google_university(NEW.user_id) THEN
      NEW.student_status := 'verified';
    ELSE
      NEW.student_status := 'unverified';
    END IF;
    NEW.role_flags := ARRAY['student'];
    NEW.driver_status := 'none';
    NEW.rating_avg := 5.00;
    NEW.rating_count := 0;
    NEW.no_show_count := 0;
    NEW.restricted_until := NULL;
    NEW.phone_verified := FALSE;
    NEW.push_subscription := NULL;
    IF NEW.avatar_key IS NOT NULL
       AND NEW.avatar_key NOT LIKE 'avatars/' || NEW.user_id || '/%' THEN
      NEW.avatar_key := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------- 2. Profile update: pin gender/campus once verified, avatar
-- prefix, created_at; university_email must stay the account email ------
CREATE OR REPLACE FUNCTION public.guard_profile_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_auth_email TEXT;
BEGIN
  IF public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.user_id = public.current_auth_user_id() THEN
    IF NOT (
      (NEW.student_status = 'pending_review'
        AND OLD.student_status IN ('unverified', 'pending_review', 'rejected'))
      OR
      (NEW.student_status = 'verified'
        AND OLD.student_status IN ('unverified', 'pending_review', 'rejected')
        AND public.auth_user_is_google_university(NEW.user_id))
    ) THEN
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
    NEW.created_at := OLD.created_at;
    -- Gender/campus drive gender-restricted trips and room placement;
    -- once verified they are admin-correction only (no flip-flopping
    -- into female_only/male_only trips).
    IF OLD.student_status = 'verified' THEN
      NEW.gender := OLD.gender;
      NEW.campus_id := OLD.campus_id;
    END IF;
    IF NEW.avatar_key IS NOT NULL
       AND NEW.avatar_key NOT LIKE 'avatars/' || NEW.user_id || '/%' THEN
      NEW.avatar_key := OLD.avatar_key;
    END IF;
    IF NEW.university_email IS DISTINCT FROM OLD.university_email THEN
      SELECT lower(trim(u.email)) INTO v_auth_email
      FROM auth.users u WHERE u.id::text = NEW.user_id;
      IF v_auth_email IS NOT NULL
         AND lower(trim(coalesce(NEW.university_email, ''))) <> v_auth_email THEN
        NEW.university_email := OLD.university_email;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- ---------- 3. Verification submissions: never self-approved, key must
-- be the caller's own verifications/<uid>/ prefix ----------------------
CREATE OR REPLACE FUNCTION public.guard_verification_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  NEW.status := 'pending';
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  NEW.rejection_reason := NULL;
  NEW.expires_at := NULL;
  IF NEW.s3_object_key NOT LIKE 'verifications/' || NEW.user_id || '/%'
     OR NEW.s3_object_key LIKE '%..%' THEN
    RAISE EXCEPTION 'invalid_verification_object_key' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS verification_submissions_guard_insert
  ON public.verification_submissions;
CREATE TRIGGER verification_submissions_guard_insert
BEFORE INSERT ON public.verification_submissions
FOR EACH ROW EXECUTE FUNCTION public.guard_verification_insert();

-- ---------- 4. Participants: direct writes cannot move/escalate a row.
-- Boarding goes through board_trip_with_pin (section 8); reserve/leave/
-- cancel RPCs run as postgres and bypass. ------------------------------
CREATE OR REPLACE FUNCTION public.guard_participant_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  NEW.trip_id := OLD.trip_id;
  NEW.user_id := OLD.user_id;
  NEW.intent_id := OLD.intent_id;
  NEW.role := OLD.role;
  NEW.seats_reserved := OLD.seats_reserved;
  -- Only self arrival is a direct write; every other transition is RPC.
  IF NOT (OLD.status = 'confirmed' AND NEW.status = 'arrived_meetup') THEN
    NEW.status := OLD.status;
    NEW.boarded_at := OLD.boarded_at;
    NEW.cancelled_at := OLD.cancelled_at;
    NEW.cancellation_reason := OLD.cancellation_reason;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_participants_guard_update
  ON public.trip_participants;
CREATE TRIGGER trip_participants_guard_update
BEFORE UPDATE ON public.trip_participants
FOR EACH ROW EXECUTE FUNCTION public.guard_participant_update();

-- Creator self-insert (group creation) must be a plain confirmed host row.
CREATE OR REPLACE FUNCTION public.guard_participant_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.status <> 'confirmed' OR NEW.role NOT IN ('split_host', 'driver') THEN
    RAISE EXCEPTION 'invalid_participant_insert' USING ERRCODE = '23514';
  END IF;
  NEW.arrived_at := NULL;
  NEW.boarded_at := NULL;
  NEW.cancelled_at := NULL;
  NEW.cancellation_reason := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_participants_guard_insert
  ON public.trip_participants;
CREATE TRIGGER trip_participants_guard_insert
BEFORE INSERT ON public.trip_participants
FOR EACH ROW EXECUTE FUNCTION public.guard_participant_insert();

-- ---------- 5. Settlements: no forged settled/amounts/fee --------------
CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.payer_id = NEW.payee_id OR NEW.gross_amount_egp < 0 THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;
  -- 10% platform fee is server-computed, never client-chosen.
  NEW.platform_fee_egp := round(NEW.gross_amount_egp * 0.10, 2);
  NEW.net_payee_amount_egp := NEW.gross_amount_egp - NEW.platform_fee_egp;
  NEW.payee_confirmed_at := NULL;
  IF NEW.status NOT IN ('pending', 'payer_sent') THEN
    NEW.status := 'pending';
    NEW.payer_marked_paid_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS settlements_guard_insert ON public.settlements;
CREATE TRIGGER settlements_guard_insert
BEFORE INSERT ON public.settlements
FOR EACH ROW EXECUTE FUNCTION public.guard_settlement_insert();

CREATE OR REPLACE FUNCTION public.guard_settlement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  -- Identity and money are immutable for both parties.
  NEW.id := OLD.id;
  NEW.trip_id := OLD.trip_id;
  NEW.payer_id := OLD.payer_id;
  NEW.payee_id := OLD.payee_id;
  NEW.gross_amount_egp := OLD.gross_amount_egp;
  NEW.platform_fee_egp := OLD.platform_fee_egp;
  NEW.net_payee_amount_egp := OLD.net_payee_amount_egp;
  NEW.calculation_breakdown := OLD.calculation_breakdown;
  NEW.created_at := OLD.created_at;
  IF v_caller = OLD.payer_id THEN
    NEW.payee_confirmed_at := OLD.payee_confirmed_at;
    IF NOT (OLD.status = 'pending' AND NEW.status IN ('pending', 'payer_sent', 'disputed')) THEN
      NEW.status := OLD.status;
    END IF;
  ELSIF v_caller = OLD.payee_id THEN
    NEW.payer_marked_paid_at := OLD.payer_marked_paid_at;
    NEW.payment_method := OLD.payment_method;
    IF NOT (OLD.status = 'payer_sent' AND NEW.status IN ('payer_sent', 'settled', 'disputed')) THEN
      NEW.status := OLD.status;
      NEW.payee_confirmed_at := OLD.payee_confirmed_at;
    END IF;
  ELSE
    RETURN OLD;
  END IF;
  IF NEW.status = 'settled' AND NEW.payee_confirmed_at IS NULL THEN
    NEW.status := OLD.status;
  END IF;
  RETURN NEW;
END;
$$;
-- trigger settlements_guard_update already exists, now invoker semantics.

-- ---------- 6. Trips: direct creator writes are bounded ---------------
CREATE OR REPLACE FUNCTION public.guard_trip_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.status := 'matching';
    IF NEW.seats_available < 0 OR NEW.seats_available > NEW.total_seats
       OR coalesce(NEW.price_per_seat_egp, 0) < 0
       OR coalesce(NEW.estimated_total_fare_egp, 0) < 0
       OR NEW.departure_window_end <= NEW.departure_window_start THEN
      RAISE EXCEPTION 'invalid_trip' USING ERRCODE = '23514';
    END IF;
    IF NEW.trip_mode = 'driver_carpool' THEN
      IF NEW.vehicle_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.creator_id
          AND v.verification_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
    ELSE
      NEW.vehicle_id := NULL;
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
  NEW.destination_label := OLD.destination_label;
  NEW.destination_point := OLD.destination_point;
  NEW.route_polyline := OLD.route_polyline;
  NEW.estimated_distance_km := OLD.estimated_distance_km;
  NEW.departure_window_start := OLD.departure_window_start;
  NEW.departure_window_end := OLD.departure_window_end;
  NEW.max_wait_minutes := OLD.max_wait_minutes;
  NEW.total_seats := OLD.total_seats;
  NEW.seats_available := OLD.seats_available;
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
$$;
DROP TRIGGER IF EXISTS trips_guard_write ON public.trips;
CREATE TRIGGER trips_guard_write
BEFORE INSERT OR UPDATE ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.guard_trip_write();

-- Creator DELETE is orphan cleanup only, never history destruction.
CREATE OR REPLACE FUNCTION public.guard_trip_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN OLD;
  END IF;
  IF OLD.status <> 'matching' OR EXISTS (
    SELECT 1 FROM public.trip_participants tp
    WHERE tp.trip_id = OLD.id AND tp.user_id <> OLD.creator_id
      AND tp.status <> 'cancelled'
  ) THEN
    RAISE EXCEPTION 'trip_delete_not_allowed' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
DROP TRIGGER IF EXISTS trips_guard_delete ON public.trips;
CREATE TRIGGER trips_guard_delete
BEFORE DELETE ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.guard_trip_delete();

-- ---------- 7. Messages / safety / blocks ------------------------------
CREATE OR REPLACE FUNCTION public.guard_trip_message_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;
  IF NEW.message_type = 'system' OR char_length(trim(NEW.body)) = 0 THEN
    RAISE EXCEPTION 'invalid_message' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trip_messages_guard_insert ON public.trip_messages;
CREATE TRIGGER trip_messages_guard_insert
BEFORE INSERT ON public.trip_messages
FOR EACH ROW EXECUTE FUNCTION public.guard_trip_message_insert();

CREATE OR REPLACE FUNCTION public.guard_safety_report_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role')
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  NEW.status := 'open';
  IF char_length(NEW.description) > 2000 THEN
    RAISE EXCEPTION 'description_too_long' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS safety_reports_guard_insert ON public.safety_reports;
CREATE TRIGGER safety_reports_guard_insert
BEFORE INSERT ON public.safety_reports
FOR EACH ROW EXECUTE FUNCTION public.guard_safety_report_insert();

ALTER TABLE public.user_blocks
  ADD CONSTRAINT user_blocks_no_self_block CHECK (blocker_id <> blocked_id);
ALTER TABLE public.trips
  ADD CONSTRAINT trips_seats_available_lte_total
  CHECK (seats_available <= total_seats);
ALTER TABLE public.settlements
  ADD CONSTRAINT settlements_amounts_nonnegative
  CHECK (gross_amount_egp >= 0 AND platform_fee_egp >= 0
         AND net_payee_amount_egp >= 0);

-- ---------- 8. Boarding PIN / share token are not readable columns ----
-- Anon could read boarding_pin + share_token off every matching trip.
REVOKE SELECT, UPDATE ON public.trips FROM anon, authenticated;
GRANT SELECT (id, campus_id, creator_id, trip_mode, vehicle_id,
  meetup_point_id, destination_label, destination_point, route_polyline,
  estimated_distance_km, departure_window_start, departure_window_end,
  max_wait_minutes, total_seats, seats_available, gender_policy,
  price_per_seat_egp, estimated_total_fare_egp, actual_total_fare_egp,
  status, created_at, updated_at)
  ON public.trips TO anon, authenticated;
GRANT UPDATE (meetup_point_id, status, updated_at)
  ON public.trips TO authenticated;

CREATE OR REPLACE FUNCTION public.get_trip_boarding_pin(p_trip_id UUID)
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT t.boarding_pin FROM public.trips t
  WHERE t.id = p_trip_id
    AND t.creator_id = public.current_auth_user_id();
$$;
REVOKE ALL ON FUNCTION public.get_trip_boarding_pin(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_boarding_pin(UUID)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.board_trip_with_pin(
  p_trip_id UUID, p_pin TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_pin TEXT;
BEGIN
  IF v_uid IS NULL OR p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN FALSE;
  END IF;
  SELECT boarding_pin INTO v_pin FROM public.trips WHERE id = p_trip_id;
  IF v_pin IS NULL OR trim(v_pin) <> p_pin THEN
    RETURN FALSE;
  END IF;
  UPDATE public.trip_participants
  SET status = 'boarded', boarded_at = now()
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status = 'arrived_meetup';
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  TO authenticated;

-- get_trip_members: verified callers only (was any signed-in account,
-- incl. unverified/no-profile, for any trip id).
CREATE OR REPLACE FUNCTION public.get_trip_members(p_trip_id UUID)
RETURNS TABLE (user_id TEXT, full_name TEXT, faculty TEXT, role TEXT,
               seats_reserved INT, status TEXT, avatar_key TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT tp.user_id, up.full_name, up.faculty, tp.role,
         tp.seats_reserved, tp.status, up.avatar_key
  FROM public.trip_participants tp
  JOIN public.user_profiles up ON up.user_id = tp.user_id
  WHERE tp.trip_id = p_trip_id
    AND tp.status <> 'cancelled'
    AND EXISTS (
      SELECT 1 FROM public.user_profiles caller
      WHERE caller.user_id = public.current_auth_user_id()
        AND caller.student_status = 'verified'
        AND (caller.restricted_until IS NULL
             OR caller.restricted_until <= now())
    )
  ORDER BY (tp.role IN ('split_host', 'driver')) DESC, tp.user_id ASC;
$$;
REVOKE ALL ON FUNCTION public.get_trip_members(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_trip_members(UUID) TO authenticated;

-- ---------- 9. Push: endpoint claim must present the existing keys;
-- endpoints are https-only (send-push SSRF surface) -------------------
CREATE OR REPLACE FUNCTION public.claim_push_subscription(
  p_endpoint TEXT, p_p256dh TEXT, p_auth TEXT, p_user_agent TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid TEXT := auth.uid()::text;
  v_existing public.push_subscriptions%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR p_endpoint IS NULL OR p_p256dh IS NULL
     OR p_auth IS NULL
     OR p_endpoint NOT LIKE 'https://%'
     OR char_length(p_endpoint) > 2000
     OR char_length(p_p256dh) > 500 OR char_length(p_auth) > 500 THEN
    RETURN FALSE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = v_uid) THEN
    RETURN FALSE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions
                 WHERE endpoint = p_endpoint)
     AND (SELECT count(*) FROM public.push_subscriptions
          WHERE user_id = v_uid) >= 10 THEN
    RETURN FALSE;
  END IF;
  SELECT * INTO v_existing FROM public.push_subscriptions
  WHERE endpoint = p_endpoint;
  -- Rebinding another account's endpoint requires the subscription keys
  -- only the owning browser holds; knowing the endpoint is not enough.
  IF FOUND AND v_existing.user_id <> v_uid
     AND (v_existing.p256dh <> p_p256dh OR v_existing.auth <> p_auth) THEN
    RETURN FALSE;
  END IF;
  INSERT INTO public.push_subscriptions
    (user_id, endpoint, p256dh, auth, user_agent, updated_at)
  VALUES (v_uid, p_endpoint, p_p256dh, p_auth, LEFT(p_user_agent, 300), now())
  ON CONFLICT (endpoint) DO UPDATE SET
    user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh,
    auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent,
    updated_at = now();
  RETURN TRUE;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_push_subscription(TEXT,TEXT,TEXT,TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_push_subscription(TEXT,TEXT,TEXT,TEXT)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_push_subscription_write()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT count(*) FROM public.push_subscriptions
      WHERE user_id = NEW.user_id) >= 10 THEN
    RAISE EXCEPTION 'push_subscription_quota' USING ERRCODE = '23514';
  END IF;
  IF NEW.endpoint NOT LIKE 'https://%'
     OR char_length(NEW.endpoint) > 2000
     OR char_length(NEW.p256dh) > 500 OR char_length(NEW.auth) > 500 THEN
    RAISE EXCEPTION 'invalid_push_subscription' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS push_subscriptions_guard_write
  ON public.push_subscriptions;
CREATE TRIGGER push_subscriptions_guard_write
BEFORE INSERT OR UPDATE ON public.push_subscriptions
FOR EACH ROW EXECUTE FUNCTION public.guard_push_subscription_write();

-- Notifications: own-row UPDATE is mark-read only.
CREATE OR REPLACE FUNCTION public.guard_notification_update()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;
  NEW.id := OLD.id; NEW.user_id := OLD.user_id; NEW.type := OLD.type;
  NEW.title := OLD.title; NEW.body := OLD.body; NEW.url := OLD.url;
  NEW.trip_id := OLD.trip_id; NEW.created_at := OLD.created_at;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS notifications_guard_update ON public.notifications;
CREATE TRIGGER notifications_guard_update
BEFORE UPDATE ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.guard_notification_update();

-- ---------- 10. Storage: avatars are verified-students only -----------
DROP POLICY IF EXISTS fareshare_uploads_select ON storage.objects;
CREATE POLICY fareshare_uploads_select ON storage.objects
FOR SELECT TO authenticated
USING (
  bucket_id = 'fareshare-uploads'
  AND (
    (storage.foldername(name))[2] = auth.uid()::text
    OR public.caller_is_admin()
    OR (
      (storage.foldername(name))[1] = 'avatars'
      AND EXISTS (
        SELECT 1 FROM public.user_profiles up
        WHERE up.user_id = auth.uid()::text
          AND up.student_status = 'verified'
      )
    )
  )
);

-- ---------- 11. Grant hygiene ------------------------------------------
-- Supabase defaults gave anon/authenticated TRUNCATE/REFERENCES/TRIGGER
-- (TRUNCATE ignores RLS) and anon EXECUTE on nearly every function.
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format(
      'REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.%I FROM anon, authenticated',
      r.tablename);
  END LOOP;
END $$;

REVOKE INSERT, UPDATE, DELETE ON public.campuses, public.campus_meetup_points,
  public.departure_rooms, public.departure_room_members
  FROM anon, authenticated;
REVOKE INSERT, DELETE ON public.notifications FROM anon, authenticated;
REVOKE UPDATE, DELETE ON public.trip_messages, public.trip_ratings,
  public.safety_reports
  FROM anon, authenticated;
REVOKE DELETE ON public.user_profiles, public.trip_participants,
  public.commute_intents, public.settlements,
  public.verification_submissions FROM anon, authenticated;

-- Internal/trigger functions: no client EXECUTE. (Policy helpers
-- check_trip_participant / is_departure_room_member /
-- current_user_is_admin / current_user_is_verified stay executable:
-- RLS policy evaluation runs as the querying role.)
REVOKE ALL ON FUNCTION
  public.guard_profile_update(), public.guard_profile_insert_activation(),
  public.guard_profile_university_email(), public.guard_settlement_update(),
  public.guard_vehicle_write(), public.guard_gender_policy_matches_creator(),
  public.guard_one_active_trip(), public.clamp_intent_mode(),
  public.recompute_profile_rating(), public.rls_auto_enable(),
  public.push_on_admin_transfer(), public.push_on_participant_joined(),
  public.push_on_participant_joined_row(public.trip_participants),
  public.push_on_participant_left(), public.push_on_participant_rejoined(),
  public.push_on_student_status(), public.push_on_trip_message(),
  public.push_on_verification_submitted(),
  public.departure_room_caller(), public.require_verified_student(public.user_profiles),
  public.open_room_for_zone(UUID, TEXT)
  FROM PUBLIC, anon, authenticated;
-- caller_is_admin is evaluated by the storage policy as the querying
-- authenticated role, so only anon/PUBLIC lose it.
REVOKE ALL ON FUNCTION public.caller_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.caller_is_admin() TO authenticated;

-- Authenticated-only RPCs: drop the default anon EXECUTE.
REVOKE ALL ON FUNCTION
  public.reserve_trip_seat(UUID, INT, UUID, TEXT),
  public.find_matching_trips(UUID), public.cancel_trip_reservation(UUID),
  public.leave_trip(UUID), public.join_or_create_room(TEXT),
  public.leave_room(UUID), public.set_room_meetup(UUID, UUID),
  public.kick_member(UUID, TEXT),
  public.post_driver_offer(UUID, INT, NUMERIC),
  public.list_open_rooms(), public.convert_room_to_trip(UUID, UUID),
  public.list_my_blocks(), public.list_blocked_user_ids(),
  public.list_my_payer_names()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.reserve_trip_seat(UUID, INT, UUID, TEXT),
  public.find_matching_trips(UUID), public.cancel_trip_reservation(UUID),
  public.leave_trip(UUID), public.join_or_create_room(TEXT),
  public.leave_room(UUID), public.set_room_meetup(UUID, UUID),
  public.kick_member(UUID, TEXT),
  public.post_driver_offer(UUID, INT, NUMERIC),
  public.list_open_rooms(), public.convert_room_to_trip(UUID, UUID),
  public.list_my_blocks(), public.list_blocked_user_ids(),
  public.list_my_payer_names()
  TO authenticated;

-- ---------- 12. PIN brute-force throttle + future-object defaults -----
CREATE TABLE IF NOT EXISTS public.boarding_pin_attempts (
  user_id TEXT NOT NULL,
  trip_id UUID NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, trip_id)
);
ALTER TABLE public.boarding_pin_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.boarding_pin_attempts FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.board_trip_with_pin(
  p_trip_id UUID, p_pin TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_uid TEXT := public.current_auth_user_id();
  v_pin TEXT;
  v_locked TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL OR p_pin IS NULL OR p_pin !~ '^[0-9]{4}$' THEN
    RETURN FALSE;
  END IF;
  SELECT locked_until INTO v_locked FROM public.boarding_pin_attempts
  WHERE user_id = v_uid AND trip_id = p_trip_id;
  IF v_locked IS NOT NULL AND v_locked > now() THEN
    RETURN FALSE;
  END IF;
  SELECT boarding_pin INTO v_pin FROM public.trips WHERE id = p_trip_id;
  IF v_pin IS NULL OR trim(v_pin) <> p_pin THEN
    INSERT INTO public.boarding_pin_attempts (user_id, trip_id, attempts)
    VALUES (v_uid, p_trip_id, 1)
    ON CONFLICT (user_id, trip_id) DO UPDATE SET
      attempts = CASE
        WHEN public.boarding_pin_attempts.locked_until IS NOT NULL
             AND public.boarding_pin_attempts.locked_until <= now()
        THEN 1 ELSE public.boarding_pin_attempts.attempts + 1 END,
      locked_until = CASE
        WHEN public.boarding_pin_attempts.attempts + 1 >= 5
        THEN now() + interval '15 minutes' ELSE NULL END,
      updated_at = now();
    RETURN FALSE;
  END IF;
  UPDATE public.trip_participants
  SET status = 'boarded', boarded_at = now()
  WHERE trip_id = p_trip_id AND user_id = v_uid
    AND status = 'arrived_meetup';
  IF FOUND THEN
    DELETE FROM public.boarding_pin_attempts
    WHERE user_id = v_uid AND trip_id = p_trip_id;
    RETURN TRUE;
  END IF;
  RETURN FALSE;
END;
$$;
REVOKE ALL ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.board_trip_with_pin(UUID, TEXT)
  TO authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM anon;
