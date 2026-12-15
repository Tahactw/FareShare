-- Driver subscription activation (Taha, 2026-12-15 voice note):
-- driver submits car docs + driving license -> Taha personally approves
-- (existing verification_submissions + admin queue) -> THEN pays a
-- 200 EGP subscription via InstaPay and uploads proof -> admin confirms
-- receipt -> driver activated for the subscription period.
--
-- Additive only: one new table + RLS + guard + helper, and one extra
-- check inside guard_trip_write's driver_carpool branch (active
-- subscription required to publish a driver trip; admin exempt via the
-- existing early return). Existing trips/chat are untouched.
--
-- Period: one semester by default (150 days, config in
-- src/lib/driver-subscription.ts; Taha to confirm). Amount is pinned
-- server-side to 200 EGP so a scripted client cannot self-activate at
-- a lower amount. The InstaPay destination is NOT stored here and is
-- never invented: it lives in the client config placeholder until
-- Taha provides it.

CREATE TABLE IF NOT EXISTS public.driver_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
  amount_egp NUMERIC(8,2) NOT NULL DEFAULT 200,
  status TEXT NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment', 'proof_submitted', 'active', 'rejected', 'expired')),
  proof_s3_key TEXT,
  rejection_reason TEXT,
  submitted_at TIMESTAMPTZ,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One open subscription cycle per driver at a time.
CREATE UNIQUE INDEX IF NOT EXISTS driver_subscriptions_one_open
  ON public.driver_subscriptions (user_id)
  WHERE status IN ('awaiting_payment', 'proof_submitted', 'active');

CREATE INDEX IF NOT EXISTS idx_driver_subscriptions_status_created
  ON public.driver_subscriptions (status, created_at);

ALTER TABLE public.driver_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS driver_subscriptions_select_own_or_admin ON public.driver_subscriptions;
CREATE POLICY driver_subscriptions_select_own_or_admin
ON public.driver_subscriptions
FOR SELECT
USING (user_id = public.current_auth_user_id() OR public.current_user_is_admin());

DROP POLICY IF EXISTS driver_subscriptions_insert_own ON public.driver_subscriptions;
CREATE POLICY driver_subscriptions_insert_own
ON public.driver_subscriptions
FOR INSERT
WITH CHECK (user_id = public.current_auth_user_id());

DROP POLICY IF EXISTS driver_subscriptions_update_own_or_admin ON public.driver_subscriptions;
CREATE POLICY driver_subscriptions_update_own_or_admin
ON public.driver_subscriptions
FOR UPDATE
USING (user_id = public.current_auth_user_id() OR public.current_user_is_admin())
WITH CHECK (user_id = public.current_auth_user_id() OR public.current_user_is_admin());

REVOKE ALL ON public.driver_subscriptions FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.driver_subscriptions TO authenticated;
GRANT ALL ON public.driver_subscriptions TO service_role;

CREATE OR REPLACE FUNCTION public.has_active_driver_subscription(p_user_id TEXT)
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
      AND (expires_at IS NULL OR expires_at > now())
  );
$$;

REVOKE ALL ON FUNCTION public.has_active_driver_subscription(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_active_driver_subscription(TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_driver_subscription_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- A driver may only open a cycle for themselves, and only after
    -- document approval (driver_status='verified'). Admin may open one
    -- for a driver (e.g. cash received in person).
    IF NOT public.current_user_is_admin() THEN
      NEW.user_id := public.current_auth_user_id();
      IF NOT EXISTS (
        SELECT 1 FROM public.user_profiles
        WHERE user_id = NEW.user_id AND driver_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'driver_not_verified' USING ERRCODE = '23514';
      END IF;
    END IF;
    NEW.amount_egp := 200;
    NEW.status := CASE
      WHEN NEW.proof_s3_key IS NOT NULL THEN 'proof_submitted'
      ELSE 'awaiting_payment'
    END;
    NEW.submitted_at := CASE
      WHEN NEW.proof_s3_key IS NOT NULL THEN now() ELSE NULL END;
    NEW.rejection_reason := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.starts_at := NULL;
    NEW.expires_at := NULL;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  -- UPDATE
  NEW.id := OLD.id;
  NEW.user_id := OLD.user_id;
  NEW.amount_egp := OLD.amount_egp;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();

  IF public.current_user_is_admin() THEN
    -- Admin confirms receipt: activation window is server-set
    -- (one semester = 150 days default; Taha to confirm period).
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN
      NEW.starts_at := now();
      NEW.expires_at := now() + interval '150 days';
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      NEW.rejection_reason := NULL;
    ELSIF NEW.status = 'rejected' AND OLD.status <> 'rejected' THEN
      NEW.reviewed_by := public.current_auth_user_id();
      NEW.reviewed_at := now();
      NEW.starts_at := NULL;
      NEW.expires_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Driver self-service: only (re)submit payment proof. Activation,
  -- expiry and review fields are admin/server territory.
  IF OLD.status IN ('awaiting_payment', 'rejected', 'proof_submitted')
     AND NEW.proof_s3_key IS NOT NULL
     AND NEW.proof_s3_key IS DISTINCT FROM OLD.proof_s3_key THEN
    NEW.status := 'proof_submitted';
    NEW.submitted_at := now();
    NEW.rejection_reason := NULL;
  ELSE
    NEW.status := OLD.status;
    NEW.proof_s3_key := OLD.proof_s3_key;
    NEW.submitted_at := OLD.submitted_at;
    NEW.rejection_reason := OLD.rejection_reason;
  END IF;
  NEW.reviewed_by := OLD.reviewed_by;
  NEW.reviewed_at := OLD.reviewed_at;
  NEW.starts_at := OLD.starts_at;
  NEW.expires_at := OLD.expires_at;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS driver_subscriptions_guard_write ON public.driver_subscriptions;
CREATE TRIGGER driver_subscriptions_guard_write
  BEFORE INSERT OR UPDATE ON public.driver_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_driver_subscription_write();

-- Publish gate: a driver trip needs an active subscription on top of
-- the verified-vehicle rule. Recreate guard_trip_write with that one
-- extra check (body otherwise identical to the live definition).
CREATE OR REPLACE FUNCTION public.guard_trip_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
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
      IF NEW.vehicle_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.vehicles v
        WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.creator_id
          AND v.verification_status = 'verified'
      ) THEN
        RAISE EXCEPTION 'verified_vehicle_required' USING ERRCODE = '23514';
      END IF;
      IF NOT public.has_active_driver_subscription(NEW.creator_id) THEN
        RAISE EXCEPTION 'driver_subscription_required' USING ERRCODE = '23514';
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
$function$;
