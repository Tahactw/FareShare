-- Settlement amount is server-computed, never client-chosen.
--
-- guard_settlement_insert already server-computed the 10% platform fee,
-- but from a gross_amount_egp the payer chose freely (any value
-- 0..20000 passed). A scripted payer could record gross=0 and, with the
-- driver confirming receipt of the real cash, evade the platform fee
-- entirely; or record gross=20000 (colluding/second account) and
-- inflate the payee's earnings/fee totals. Money is immutable after
-- insert (guard_settlement_update), so insert is the only moment to fix.
--
-- The expected share is deterministic from server data and identical to
-- the client's calculateShare (summary page), which is the only legit
-- writer and has no negotiated-amount input:
--   driver_carpool: payer seats_reserved * price_per_seat_egp
--   rider_split:    round-to-nearest-5(
--                     coalesce(actual, estimated) fare
--                     / total boarded seats * payer seats_reserved),
--                   0 when no seats boarded (the UI shows 0 then too).
-- totalBoardedSeats is replicated including its legacy fallback: when
-- no non-driver, non-cancelled rider has any boarding metadata, all
-- such riders' seats count as boarded.
-- calculation_breakdown is likewise overwritten with the server values.
-- Live at fix time: 0 settlements -- preventive.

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
    'platform_fee_egp', round(v_gross * 0.10, 2),
    'net_payee_amount_egp', v_gross - round(v_gross * 0.10, 2)
  );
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
