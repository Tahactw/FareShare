-- Issue #798 (Taha, GitHub issues 2026-12-17): the trip summary's
-- canPay accepted any participant with status confirmed/arrived/
-- boarded/completed even after the trip completed with no boarding
-- evidence, and guard_settlement_insert computed a full fare for
-- them — a rider who never boarded could be asked to pay and record
-- payer_sent. Fix: after trip completion, initiating a settlement
-- (insert, or pending -> payer_sent) requires boarding evidence
-- (boarded_at or status boarded/completed), with the legacy
-- assume-all-boarded fallback when no rider has boarding metadata.
-- Cash paid at the curb before boarding (payer_sent recorded while
-- the trip was live) remains confirmable. Client gate aligned in
-- src/app/trips/[id]/summary/ClientPage.tsx. Insert guard recreated
-- from 20261217043000 with the one addition; update guard recreated
-- from its live definition, now SECURITY DEFINER for the metadata
-- read, bypass keyed on the JWT sub like the insert guard.

CREATE OR REPLACE FUNCTION public.guard_settlement_insert()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_trip public.trips%ROWTYPE;
  v_payer_seats INT;
  v_payer_status TEXT;
  v_payer_boarded_at TIMESTAMPTZ;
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

  -- One settlement per (trip, payer), whoever the payee was: leave_trip
  -- transfers creator_id to the next member when the creator leaves a
  -- matching rider_split trip, and the unique index only covers
  -- (trip_id, payer_id, payee_id) — so a rider who already paid the
  -- previous creator could insert a second settlement to the new
  -- creator for the same cash. Advisory lock serializes concurrent
  -- inserts for the same (trip, payer) so the existence check is
  -- race-free without a new unique index (historical rows untouched).
  PERFORM pg_advisory_xact_lock(
    hashtextextended(NEW.trip_id::text || ':' || NEW.payer_id, 0));
  IF EXISTS (
    SELECT 1 FROM public.settlements
    WHERE trip_id = NEW.trip_id AND payer_id = NEW.payer_id
  ) THEN
    RAISE EXCEPTION 'duplicate_settlement' USING ERRCODE = '23505';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = NEW.trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;
  SELECT seats_reserved, status, boarded_at
    INTO v_payer_seats, v_payer_status, v_payer_boarded_at
  FROM public.trip_participants
  WHERE trip_id = NEW.trip_id AND user_id = NEW.payer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_settlement' USING ERRCODE = '23514';
  END IF;

  -- Issue #798: cash may change hands at the curb before boarding, so
  -- confirmed/arrived riders may settle while the trip is live. Once
  -- the trip completes, initiating a settlement requires boarding
  -- evidence (boarded_at, or status boarded/completed). Legacy trips
  -- with no boarding metadata for any rider keep the assume-all-boarded
  -- fallback the summary page uses. Existing payer_sent/settled rows
  -- are untouched: that cash really moved before boarding.
  IF v_trip.status = 'completed'
     AND v_payer_boarded_at IS NULL
     AND v_payer_status NOT IN ('boarded', 'completed')
     AND EXISTS (
       SELECT 1 FROM public.trip_participants r
       WHERE r.trip_id = NEW.trip_id
         AND r.role <> 'driver'
         AND r.status NOT IN ('cancelled', 'left')
         AND (r.boarded_at IS NOT NULL
              OR r.status IN ('boarded', 'completed', 'no_show'))
     ) THEN
    RAISE EXCEPTION 'unboarded_rider' USING ERRCODE = '23514';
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

CREATE OR REPLACE FUNCTION public.guard_settlement_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller TEXT := public.current_auth_user_id();
BEGIN
  -- SECURITY DEFINER (issue #798: the unboarded check below reads the
  -- trip and other riders' boarding metadata, which RLS does not
  -- expose to the payer). Bypass keyed on the end-user JWT, not
  -- current_user (always the owner here): direct SQL / service_role
  -- carry no user sub. Same pattern as guard_settlement_insert.
  IF v_caller IS NULL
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
    -- Issue #798: a pending row created before completion must not be
    -- marked payer_sent afterwards by a rider who never boarded.
    -- payer_sent rows recorded before completion stay confirmable.
    IF OLD.status = 'pending' AND NEW.status = 'payer_sent'
       AND EXISTS (
         SELECT 1 FROM public.trips t
         JOIN public.trip_participants tp
           ON tp.trip_id = t.id AND tp.user_id = OLD.payer_id
         WHERE t.id = OLD.trip_id
           AND t.status = 'completed'
           AND tp.boarded_at IS NULL
           AND tp.status NOT IN ('boarded', 'completed')
           AND EXISTS (
             SELECT 1 FROM public.trip_participants r
             WHERE r.trip_id = t.id
               AND r.role <> 'driver'
               AND r.status NOT IN ('cancelled', 'left')
               AND (r.boarded_at IS NOT NULL
                    OR r.status IN ('boarded', 'completed', 'no_show'))
           )
       ) THEN
      RAISE EXCEPTION 'unboarded_rider' USING ERRCODE = '23514';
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
