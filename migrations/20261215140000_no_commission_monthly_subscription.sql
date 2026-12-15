-- Money model change (Taha, 2026-12-15 12:47 EET): «ما فيش نسبة، هي
-- اشتراك في أول الشهر بس، دي الحاجة الوحيدة اللي نكسب منها فلوس،
-- هو يتعامل مع الناس ياخد منهم فلوس لما يوصلهم».
--
-- 1. NO commission: new settlements record platform_fee_egp = 0 and
--    net = gross (driver keeps 100%, collects cash from riders on
--    drop-off). Historical settlement rows are NOT rewritten.
-- 2. Subscription is monthly: 200 EGP, renewed at the start of each
--    month; admin confirmation activates until the end of that
--    calendar month (Africa/Cairo). Existing active subscriptions
--    keep the expiry they were confirmed with.
-- Amount stays pinned at 200 EGP server-side; InstaPay destination
-- remains a client config placeholder, never invented.

CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_payer_seats INT;
  v_boarded_seats INT;
  v_fare NUMERIC;
  v_gross NUMERIC;
BEGIN
  -- SECURITY DEFINER (authenticated holds only column-level SELECT grants,
  -- so reading the trip row needs the owner). Bypass is therefore keyed
  -- on the end-user JWT, not current_user (always the owner here):
  -- direct SQL / service_role carry no user sub.
  IF public.current_auth_user_id() IS NULL
     OR public.current_user_is_admin() THEN
    RETURN NEW;
  END IF;
  IF NEW.payer_id = NEW.payee_id OR NEW.gross_amount_egp < 0 THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;
  SELECT seats_reserved INTO v_payer_seats
  FROM public.trip_participants
  WHERE trip_id = NEW.trip_id AND user_id = NEW.payer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

  IF v_trip.trip_mode = 'driver_carpool' THEN
    v_gross := v_payer_seats * coalesce(v_trip.price_per_seat_egp, 0);
    NEW.calculation_breakdown := jsonb_build_object(
      'trip_mode', 'driver_carpool',
      'seats_reserved', v_payer_seats,
      'price_per_seat_egp', coalesce(v_trip.price_per_seat_egp, 0),
      'formula', 'seats_reserved * price_per_seat_egp',
      'server_computed', true
    );
  ELSE
    v_fare := coalesce(v_trip.actual_total_fare_egp,
                       v_trip.estimated_total_fare_egp, 0);
    SELECT coalesce(sum(seats_reserved), 0) INTO v_boarded_seats
    FROM public.trip_participants tp
    WHERE tp.trip_id = NEW.trip_id
      AND tp.role <> 'driver'
      AND tp.status <> 'cancelled'
      AND (
        tp.boarded_at IS NOT NULL
        OR tp.status IN ('boarded', 'completed')
        OR NOT EXISTS (
          SELECT 1 FROM public.trip_participants r
          WHERE r.trip_id = NEW.trip_id
            AND r.role <> 'driver'
            AND r.status <> 'cancelled'
            AND (r.boarded_at IS NOT NULL
                 OR r.status IN ('boarded', 'completed', 'no_show'))
        )
      );
    IF v_boarded_seats <= 0 THEN
      v_gross := 0;
    ELSE
      v_gross := round((v_fare / v_boarded_seats * v_payer_seats) / 5) * 5;
    END IF;
    NEW.calculation_breakdown := jsonb_build_object(
      'trip_mode', v_trip.trip_mode,
      'seats_reserved', v_payer_seats,
      'total_fare_egp', v_fare,
      'fare_source', CASE WHEN v_trip.actual_total_fare_egp IS NOT NULL
                          THEN 'actual_total_fare_egp'
                          ELSE 'estimated_total_fare_egp' END,
      'total_boarded_seats', v_boarded_seats,
      'formula', '(total_fare / total_boarded_seats) * seats_reserved, rounded to nearest 5 EGP',
      'server_computed', true
    );
  END IF;

  NEW.gross_amount_egp := v_gross;
  NEW.calculation_breakdown := NEW.calculation_breakdown || jsonb_build_object(
    'gross_amount_egp', v_gross,
    'platform_fee_egp', 0,
    'net_payee_amount_egp', v_gross
  );
  -- NO commission (Taha, 2026-12-15): fee is always 0, driver keeps
  -- the whole fare. Server-set so no client can record a deduction.
  NEW.platform_fee_egp := 0;
  NEW.net_payee_amount_egp := NEW.gross_amount_egp;
  NEW.payee_confirmed_at := NULL;
  IF NEW.status NOT IN ('pending', 'payer_sent') THEN
    NEW.status := 'pending';
    NEW.payer_marked_paid_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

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
    -- Admin confirms receipt: activation window is server-set.
    -- Monthly subscription (Taha, 2026-12-15): active until the end
    -- of the current calendar month (Africa/Cairo), renewed at the
    -- start of the next month.
    IF NEW.status = 'active' AND OLD.status <> 'active' THEN
      NEW.starts_at := now();
      NEW.expires_at :=
        ((date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')
          + interval '1 month') AT TIME ZONE 'Africa/Cairo')
        - interval '1 second';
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
